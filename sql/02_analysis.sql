CREATE VIEW trend AS
WITH grains(grain) AS (VALUES ('day'),('week'),('month')),
periods AS (
  SELECT *, CASE grain WHEN 'day' THEN date(purchased) WHEN 'week' THEN
    date(purchased,'-' || ((CAST(strftime('%w',purchased) AS INTEGER)+6)%7) || ' days')
    ELSE date(purchased,'start of month') END AS period
  FROM order_detail CROSS JOIN grains
)
SELECT grain,period,COUNT(*) AS orders,SUM(valid) AS valid_orders,
  ROUND(COALESCE(SUM(CASE WHEN valid THEN item_cents END),0)/100.0,2) AS gmv,
  ROUND(AVG(CASE WHEN valid THEN item_cents END)/100.0,2) AS aov,
  AVG(on_time) AS on_time_rate,AVG(delivery_days) AS avg_delivery_days,
  AVG(CASE WHEN valid AND review_score IS NOT NULL THEN review_score>=4 END) AS positive_review_rate,
  SUM(repeated)*1.0/NULLIF(SUM(repeat_eligible),0) AS repeat90_rate,
  SUM(CASE WHEN valid THEN freight_cents END)*1.0/
    NULLIF(SUM(CASE WHEN valid THEN item_cents+freight_cents END),0) AS freight_share
FROM periods GROUP BY grain,period;

CREATE VIEW funnel AS
WITH totals AS (
  SELECT COUNT(*) AS placed,SUM(paid_ok) AS paid,SUM(shipped_ok) AS sent,SUM(delivered_ok) AS received,
    SUM(repeat_eligible) AS mature,SUM(repeated) AS repeats,
    AVG(CASE WHEN paid_ok THEN julianday(approved)-julianday(purchased) END) AS pay_days,
    AVG(CASE WHEN shipped_ok THEN julianday(shipped)-julianday(approved) END) AS ship_days,
    AVG(CASE WHEN delivered_ok THEN julianday(delivered)-julianday(shipped) END) AS transit_days,
    AVG(julianday(next_purchase)-julianday(delivered)) AS repeat_days
  FROM order_detail
), counts AS (
  SELECT 'placed' AS stage,placed AS reached,placed AS eligible,NULL AS avg_stage_days FROM totals
  UNION ALL SELECT 'paid',paid,placed,pay_days FROM totals
  UNION ALL SELECT 'shipped',sent,paid,ship_days FROM totals
  UNION ALL SELECT 'delivered',received,sent,transit_days FROM totals
  UNION ALL SELECT 'repeat90',repeats,mature,repeat_days FROM totals
)
SELECT stage,reached,eligible,reached*1.0/NULLIF(eligible,0) AS conversion,avg_stage_days FROM counts;

CREATE VIEW benchmark AS
WITH sales AS (
  SELECT o.order_id,o.region,i.seller_id,i.price_cents,i.freight_cents
  FROM fact_orders o JOIN fact_order_items i USING(order_id) WHERE o.valid=1
), units AS (
  SELECT 'region' AS dimension,region AS member,* FROM sales UNION ALL
  SELECT 'seller',seller_id,* FROM sales
), sums AS (
  SELECT dimension,member,COUNT(DISTINCT order_id) AS orders,
    SUM(price_cents)/100.0 AS gmv,SUM(freight_cents)/100.0 AS freight,
    COUNT(DISTINCT seller_id) AS active_sellers FROM units GROUP BY dimension,member
)
SELECT dimension,member,orders,gmv,ROUND(gmv/orders,2) AS aov,freight,
  gmv/NULLIF(freight,0) AS gmv_per_freight,active_sellers,
  ROUND(gmv/active_sellers,2) AS gmv_per_seller,
  RANK() OVER(PARTITION BY dimension ORDER BY gmv DESC) AS gmv_rank FROM sums;

-- March is compared to February even if a region recorded no February sales.
CREATE TABLE region_month AS
WITH RECURSIVE months(period) AS (
  SELECT date(first_sale,'start of month') FROM coverage
  UNION ALL SELECT date(period,'+1 month') FROM months,coverage
  WHERE period<date(last_sale,'start of month')
), calendar_coverage AS (
  SELECT date(purchased,'start of month') AS period,COUNT(DISTINCT date(purchased)) AS selling_days
  FROM fact_orders WHERE valid=1 GROUP BY 1
), observed AS (
  SELECT date(purchased,'start of month') AS period,region,SUM(item_cents) AS item,
    SUM(freight_cents) AS freight,COUNT(*) AS orders,AVG(delivery_days) AS delivery_days,
    AVG(review_score) AS review_score,SUM(repeat_eligible) AS mature,SUM(repeated) AS repeats
  FROM order_detail WHERE valid=1 GROUP BY 1,2
)
SELECT m.period,r.region,COALESCE(o.item,0) AS item,COALESCE(o.orders,0) AS orders,
  o.freight*1.0/NULLIF(o.item+o.freight,0) AS freight_share,o.delivery_days,o.review_score,
  COALESCE(o.mature,0) AS mature,o.repeats*1.0/NULLIF(o.mature,0) AS repeat90_rate,
  (COALESCE(cc.selling_days,0)=CAST(strftime('%d',m.period,'+1 month','-1 day') AS INTEGER)) AS full_month
FROM months m CROSS JOIN dim_region r LEFT JOIN calendar_coverage cc ON cc.period=m.period
LEFT JOIN observed o ON m.period=o.period AND r.region=o.region;

CREATE VIEW alerts AS
WITH monthly AS (
  SELECT period,SUM(item)/100.0 AS gmv,SUM(orders) AS orders,
    SUM(item)/100.0/NULLIF(SUM(orders),0) AS aov FROM region_month WHERE full_month=1 GROUP BY period
), metrics AS (
  SELECT period,'gmv' AS metric,gmv AS value FROM monthly UNION ALL
  SELECT period,'orders',orders FROM monthly UNION ALL SELECT period,'aov',aov FROM monthly
), compared AS (
  SELECT *,LAG(value) OVER w AS prev,LAG(period) OVER w AS prior_month FROM metrics
  WINDOW w AS (PARTITION BY metric ORDER BY period)
), changes AS (
  SELECT *,1.0*(value-prev)/NULLIF(prev,0) AS mom FROM compared
)
SELECT period,metric,ROUND(value,2) AS current_value,ROUND(prev,2) AS previous_value,
  mom,CASE WHEN ABS(mom)>=0.10 THEN 1 ELSE 0 END AS alert FROM changes WHERE prior_month=date(period,'-1 month');

CREATE VIEW drilldown AS
WITH compared AS (
  SELECT period,region,item,LAG(item) OVER w AS prev,LAG(period) OVER w AS prior_month
  FROM region_month WHERE full_month=1 WINDOW w AS (PARTITION BY region ORDER BY period)
)
SELECT period,region,item/100.0 AS gmv,prev/100.0 AS previous_gmv,(item-prev)/100.0 AS delta_gmv
FROM compared WHERE prior_month=date(period,'-1 month');
