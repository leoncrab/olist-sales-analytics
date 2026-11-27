"""Build Olist sales marts with SQLite and Python's standard library."""
import argparse
import csv
from decimal import Decimal
from itertools import islice
from math import fsum, sqrt
from pathlib import Path
import sqlite3
import tempfile

SQL_DIR = Path(__file__).resolve().parents[1] / "sql"
# (source filename stem, columns in the local staging table)
SOURCES = {
    "customers": ("customers", "customer_id customer_unique_id customer_state"),
    "orders": ("orders", "order_id customer_id order_status order_purchase_timestamp order_approved_at order_delivered_carrier_date order_delivered_customer_date order_estimated_delivery_date"),
    "order_items": ("order_items", "order_id order_item_id product_id seller_id price freight_value"),
    "payments": ("order_payments", "order_id payment_sequential payment_value"),
    "reviews": ("order_reviews", "order_id review_id review_score review_creation_date review_answer_timestamp"),
    "sellers": ("sellers", "seller_id seller_state"),
    "products": ("products", "product_id product_category_name"),
    "geolocation": ("geolocation", "geolocation_zip_code_prefix geolocation_state"),
    "categories": ("product_category_name_translation", "product_category_name product_category_name_english"),
}
MONEY = {"price", "freight_value", "payment_value"}
INTS = {"order_item_id", "payment_sequential", "review_score"}
EXPORTS = {
    "trend": "ORDER BY grain,period",
    "funnel": "",
    "benchmark": "ORDER BY dimension,gmv_rank,member",
    "alerts": "ORDER BY period,metric",
    "drilldown": "ORDER BY period,delta_gmv,region",
}


def centavos(value):
    number = Decimal(value) * 100
    if not number.is_finite() or number != number.to_integral_value() or number < 0:
        raise ValueError(f"Invalid non-negative currency amount: {value!r}")
    return int(number)


def load_sources(db, data):
    counts = []
    for table, (stem, columns) in SOURCES.items():
        name = stem if table == "categories" else f"olist_{stem}_dataset"
        path = data / f"{name}.csv"
        fields = columns.split()
        types = ["INTEGER" if f in MONEY | INTS else "TEXT" for f in fields]
        db.execute(f"CREATE TABLE {table} ({', '.join(f'{f} {t}' for f,t in zip(fields,types))})")
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle)
            headers = next(reader)
            indexes = [headers.index(f) for f in fields]
            converters = [centavos if f in MONEY else int if f in INTS else str for f in fields]
            rows = (tuple(conv(row[i]) if row[i] else None for i,conv in zip(indexes,converters))
                    for row in reader)
            count = 0
            while batch := list(islice(rows, 5000)):
                db.executemany(f"INSERT INTO {table} VALUES({','.join('?' for _ in fields)})", batch)
                count += len(batch)
            counts.append((f"source_rows_{table}", count))
    return counts


def inspect_source(db):
    fatal = {
        "duplicate_order_ids": "SELECT count(*)-count(DISTINCT order_id) FROM orders",
        "duplicate_payment_keys": "SELECT count(*) FROM (SELECT 1 FROM payments GROUP BY order_id,payment_sequential HAVING count(*)>1)",
        "invalid_order_purchase_date": "SELECT count(*) FROM orders WHERE julianday(order_purchase_timestamp) IS NULL",
        "invalid_event_timestamp": """SELECT count(*) FROM orders WHERE
            (order_approved_at IS NOT NULL AND julianday(order_approved_at) IS NULL) OR
            (order_delivered_carrier_date IS NOT NULL AND julianday(order_delivered_carrier_date) IS NULL) OR
            (order_delivered_customer_date IS NOT NULL AND julianday(order_delivered_customer_date) IS NULL) OR
            (order_estimated_delivery_date IS NOT NULL AND julianday(order_estimated_delivery_date) IS NULL)""",
        "invalid_status": """SELECT count(*) FROM orders WHERE order_status IS NULL OR order_status NOT IN
            ('approved','canceled','created','delivered','invoiced','processing','shipped','unavailable')""",
        "missing_customer_key": "SELECT count(*) FROM customers WHERE customer_id IS NULL OR customer_unique_id IS NULL OR customer_state IS NULL",
        "invalid_review_score": "SELECT count(*) FROM reviews WHERE review_score IS NULL OR review_score NOT BETWEEN 1 AND 5",
        "missing_line_fields": "SELECT count(*) FROM order_items WHERE price IS NULL OR freight_value IS NULL OR order_item_id IS NULL",
        "missing_payment_fields": "SELECT count(*) FROM payments WHERE payment_sequential IS NULL OR payment_value IS NULL",
    }
    dimensions = [("orders", "customers", "customer_id"), ("order_items", "sellers", "seller_id"),
                  ("order_items", "products", "product_id")]
    for table in ("order_items", "reviews", "payments"):
        dimensions.append((table, "orders", "order_id"))
    for source, destination, key in dimensions:
        fatal[f"orphan_{source}_{destination}"] = (
            f"SELECT count(*) FROM {source} s LEFT JOIN {destination} d USING({key}) WHERE d.{key} IS NULL"
        )
    results = [(label,db.execute(query).fetchone()[0]) for label,query in fatal.items()]
    failures = [f"{label}={value}" for label,value in results if value]
    if failures:
        raise ValueError("Input quality checks failed: " + ", ".join(failures))
    return results


def inspect_model(db):
    checks = {
        "source_orders": "SELECT count(*) FROM orders",
        "fact_orders": "SELECT count(*) FROM fact_orders",
        "valid_orders": "SELECT sum(valid) FROM fact_orders",
        "missing_item_orders": "SELECT count(*) FROM fact_orders WHERE item_cents IS NULL",
        "missing_payment_orders": "SELECT count(*) FROM fact_orders WHERE paid_cents IS NULL",
        "missing_review_orders": "SELECT count(*) FROM fact_orders WHERE review_score IS NULL",
        "orders_with_multiple_reviews": "SELECT count(*) FROM (SELECT 1 FROM reviews GROUP BY order_id HAVING count(*)>1)",
        "paid_timestamp_out_of_sequence": "SELECT count(*) FROM fact_orders WHERE approved IS NOT NULL AND paid_ok=0",
        "shipped_timestamp_out_of_sequence": "SELECT count(*) FROM fact_orders WHERE shipped IS NOT NULL AND shipped_ok=0",
        "delivered_timestamp_out_of_sequence": "SELECT count(*) FROM fact_orders WHERE delivered IS NOT NULL AND delivered_ok=0",
        "first_valid_purchase": "SELECT first_sale FROM coverage",
        "last_valid_purchase": "SELECT last_sale FROM coverage",
        "mature_repeat_orders": "SELECT count(*) FROM fact_repeat",
        "raw_valid_item_cents": """SELECT coalesce(sum(i.price),0) FROM order_items i JOIN orders o USING(order_id)
            WHERE o.order_status NOT IN ('canceled','unavailable')""",
        "fact_valid_item_cents": "SELECT coalesce(sum(item_cents),0) FROM fact_orders WHERE valid=1",
    }
    result = {name:db.execute(query).fetchone()[0] for name,query in checks.items()}
    if result["source_orders"] != result["fact_orders"] or result["raw_valid_item_cents"] != result["fact_valid_item_cents"]:
        raise ValueError("Order/GMV control totals did not reconcile")
    if not result["valid_orders"]:
        raise ValueError("Input contains no valid orders")
    return list(result.items())


def write_table(path, columns, rows):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(columns)
        writer.writerows(rows)


def correlation(points):
    if len(points) < 3:
        return None
    x_avg = fsum(x for x,y in points)/len(points)
    y_avg = fsum(y for x,y in points)/len(points)
    centered = [(x-x_avg,y-y_avg) for x,y in points]
    denominator = sqrt(fsum(x*x for x,y in centered)*fsum(y*y for x,y in centered))
    return fsum(x*y for x,y in centered)/denominator if denominator else None


def drivers(db, out):
    # Match adjacent complete calendar months. Region-size confounding and
    # retrospective event availability are documented in the metrics dictionary.
    pairs = """SELECT a.period,a.region,a.delivery_days,a.review_score,a.freight_share,
        b.item/100.0 AS gmv, CASE WHEN b.mature>=30 THEN b.repeat90_rate END AS repeat90_rate
        FROM region_month a JOIN region_month b ON a.region=b.region AND b.period=date(a.period,'+1 month')
        WHERE a.full_month=1 AND b.full_month=1 AND a.orders>=30 AND b.orders>=30"""
    db.execute("CREATE TEMP TABLE pairs AS " + pairs)
    coefficients, bins = [], []
    for feature in ("delivery_days", "freight_share", "review_score"):
        for outcome in ("gmv", "repeat90_rate"):
            points = db.execute(f"SELECT {feature},{outcome} FROM pairs WHERE {feature} IS NOT NULL "
                                f"AND {outcome} IS NOT NULL").fetchall()
            coefficients.append((feature,outcome,len(points),correlation(points)))
        grouped = db.execute(f"""
            WITH ranked AS (
              SELECT *,NTILE(4) OVER(ORDER BY {feature},period,region) AS quartile FROM pairs
              WHERE {feature} IS NOT NULL
            ) SELECT quartile,count(*),avg({feature}),avg(gmv),avg(repeat90_rate),count(repeat90_rate)
              FROM ranked GROUP BY quartile ORDER BY quartile
        """)
        bins.extend((feature,*row) for row in grouped)
    write_table(out / "correlations.csv", ["feature","outcome","n","r"], coefficients)
    write_table(out / "quantiles.csv", ["feature","quartile","n","mean_feature","mean_gmv",
                                        "repeat90_rate","n_repeat90"], bins)


def build(data, out, database=None):
    out.mkdir(parents=True, exist_ok=True)
    # Keep the per-order warehouse private by default. CSVs are replaced only
    # after all queries and reconciliation checks succeed.
    with tempfile.TemporaryDirectory(dir=out) as staging:
        stage = Path(staging)
        db = sqlite3.connect(stage / "sales.sqlite")
        try:
            quality = load_sources(db,data)
            quality.extend(inspect_source(db))
            db.executescript((SQL_DIR / "01_warehouse.sql").read_text(encoding="utf-8"))
            quality.extend(inspect_model(db))
            db.executescript((SQL_DIR / "02_analysis.sql").read_text(encoding="utf-8"))
            for name,order in EXPORTS.items():
                cursor = db.execute(f"SELECT * FROM {name} {order}")
                write_table(stage / f"{name}.csv", [c[0] for c in cursor.description], cursor)
            drivers(db,stage)
            write_table(stage / "quality.csv", ["check_name","value"], quality)
            db.commit()
        finally:
            db.close()
        if database:
            import shutil
            database.parent.mkdir(parents=True, exist_ok=True)
            # Copy into a sibling temporary file so even a cross-device target
            # can be replaced atomically.
            with tempfile.NamedTemporaryFile(dir=database.parent, delete=False) as fp:
                tmp = Path(fp.name)
            try:
                shutil.copyfile(stage / "sales.sqlite", tmp)
                tmp.replace(database)
            finally:
                tmp.unlink(missing_ok=True)
        for path in sorted(stage.glob("*.csv")):
            path.replace(out / path.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True, help="Directory containing nine Olist CSVs")
    parser.add_argument("--out", type=Path, required=True, help="Destination for aggregate CSVs")
    parser.add_argument("--database", type=Path, help="Optional path to retain a private SQLite warehouse")
    args = parser.parse_args()
    build(args.data, args.out, args.database)
