-- Order and order-line grains are retained separately. Currency columns in the
-- warehouse are integer centavos; currency columns in exports are BRL.
CREATE TABLE dim_customer AS SELECT customer_id, customer_unique_id, customer_state FROM customers;
CREATE UNIQUE INDEX dim_customer_id ON dim_customer(customer_id);
CREATE TABLE dim_region AS SELECT DISTINCT customer_state AS region FROM customers;
CREATE TABLE dim_seller AS SELECT seller_id, seller_state FROM sellers;
CREATE UNIQUE INDEX dim_seller_id ON dim_seller(seller_id);
CREATE TABLE dim_product AS SELECT product_id, product_category_name FROM products;
CREATE UNIQUE INDEX dim_product_id ON dim_product(product_id);

CREATE TABLE fact_order_items AS SELECT order_id,order_item_id,product_id,seller_id,
    price AS price_cents, freight_value AS freight_cents FROM order_items;
CREATE UNIQUE INDEX line_key ON fact_order_items(order_id, order_item_id);

CREATE TABLE fact_orders AS
WITH money AS (
  SELECT order_id,SUM(price_cents) AS item_cents,SUM(freight_cents) AS freight_cents
  FROM fact_order_items GROUP BY order_id
), payment AS (
  SELECT order_id,SUM(payment_value) AS paid_cents FROM payments GROUP BY order_id
), ranked_reviews AS (
  SELECT order_id,review_score,ROW_NUMBER() OVER (
    PARTITION BY order_id ORDER BY review_answer_timestamp DESC,
    review_creation_date DESC,review_id DESC,review_score DESC) AS priority
  FROM reviews
), events AS (
  SELECT o.order_id,c.customer_id,c.customer_unique_id,c.customer_state AS region,
    o.order_status,o.order_purchase_timestamp AS purchased,o.order_approved_at AS approved,
    o.order_delivered_carrier_date AS shipped,o.order_delivered_customer_date AS delivered,
    o.order_estimated_delivery_date AS promised,m.item_cents,m.freight_cents,
    p.paid_cents,r.review_score,
    (o.order_status NOT IN ('canceled','unavailable') AND m.item_cents IS NOT NULL) AS valid
  FROM orders o JOIN dim_customer c USING(customer_id)
  LEFT JOIN money m USING(order_id) LEFT JOIN payment p USING(order_id)
  LEFT JOIN ranked_reviews r ON r.order_id=o.order_id AND r.priority=1
)
SELECT *,
  COALESCE(approved>=purchased,0) AS paid_ok,
  COALESCE(approved>=purchased AND shipped>=approved,0) AS shipped_ok,
  COALESCE(approved>=purchased AND shipped>=approved AND delivered>=shipped,0) AS delivered_ok
FROM events;
CREATE UNIQUE INDEX order_key ON fact_orders(order_id);
CREATE INDEX customer_next ON fact_orders(customer_unique_id,purchased) WHERE valid=1;
CREATE TABLE coverage AS SELECT MIN(purchased) AS first_sale,MAX(purchased) AS last_sale
  FROM fact_orders WHERE valid=1;

-- An indexed lookup finds the first later eligible purchase after delivery,
-- even when there were several overlapping orders before that delivery.
CREATE TABLE fact_repeat AS
SELECT o.order_id, (
  SELECT MIN(n.purchased) FROM fact_orders n
  WHERE n.customer_unique_id=o.customer_unique_id AND n.valid=1
    AND n.purchased>o.delivered AND n.purchased<=datetime(o.delivered,'+90 days')
) AS next_purchase
FROM fact_orders o CROSS JOIN coverage c WHERE o.delivered_ok=1
AND datetime(o.delivered,'+90 days')<=c.last_sale;
CREATE UNIQUE INDEX repeat_key ON fact_repeat(order_id);

CREATE VIEW order_detail AS SELECT o.*,
  (r.order_id IS NOT NULL) AS repeat_eligible,
  (r.next_purchase IS NOT NULL) AS repeated,r.next_purchase,
  CASE WHEN delivered_ok=1 THEN julianday(delivered)-julianday(purchased) END AS delivery_days,
  CASE WHEN delivered_ok=1 AND promised IS NOT NULL THEN date(delivered)<=date(promised) END AS on_time
FROM fact_orders o LEFT JOIN fact_repeat r USING(order_id);
