"""Package aggregate CSV files for offline use. Run after pipeline/build.py."""

import argparse
import csv
import json
import math
import os
import tempfile
from pathlib import Path


TABLES = {
    "trend": "grain period orders valid_orders gmv aov on_time_rate avg_delivery_days",
    "funnel": "stage reached eligible conversion avg_stage_days",
    "benchmark": "dimension member orders gmv aov freight gmv_per_freight active_sellers gmv_per_seller gmv_rank",
    "alerts": "period metric current_value previous_value mom alert",
    "drilldown": "period region gmv previous_gmv delta_gmv",
    "correlations": "feature outcome n r",
    "quantiles": "feature quartile n mean_feature mean_gmv repeat90_rate n_repeat90",
}
TEXT_FIELDS = {"grain", "period", "stage", "dimension", "member", "metric", "region", "feature", "outcome"}


def read_rows(path, columns):
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        missing = set(columns).difference(reader.fieldnames or [])
        if missing:
            raise ValueError(f"{path.name} lacks {sorted(missing)}")
        rows = []
        for row in reader:
            values = []
            for key in columns:
                cell = row[key]
                if key in TEXT_FIELDS:
                    values.append(cell)
                elif cell == "" or cell is None:
                    values.append(None)
                else:
                    value = float(cell)
                    if not math.isfinite(value):
                        raise ValueError(f"{path.name}:{reader.line_num}: invalid {key}")
                    values.append(int(value) if value.is_integer() else value)
            rows.append(values)
    return {"columns": columns, "rows": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing aggregate CSV files")
    args = parser.parse_args()
    bundle = {
        name: read_rows(args.directory / f"{name}.csv", fields.split())
        for name, fields in TABLES.items()
    }
    if not any(row[0] == "day" for row in bundle["trend"]["rows"]):
        raise ValueError("trend.csv has no daily observations")
    target = Path(__file__).resolve().with_name("data.js")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as output:
        output.write("window.OLIST_DATA=")
        json.dump(bundle, output, allow_nan=False, ensure_ascii=False, separators=(",", ":"))
        output.write(";\n")
    os.chmod(output.name, 0o644)
    os.replace(output.name, target)
    print(f"{target.name}: " + ", ".join(f"{name}={len(table['rows'])}" for name, table in bundle.items()))


if __name__ == "__main__":
    main()
