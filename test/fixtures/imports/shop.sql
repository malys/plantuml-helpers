-- CREATE TABLE old (id int);
CREATE TABLE IF NOT EXISTS customers (
  id bigserial PRIMARY KEY,
  email varchar(255) NOT NULL UNIQUE, -- the login, with a comma
  name text DEFAULT 'a, (b',
  created_at timestamp with time zone NOT NULL
);
CREATE TABLE `orders` (
  `id` bigint unsigned NOT NULL,
  `customer_id` bigint NOT NULL,
  `coupon_id` int REFERENCES coupons (id),
  `total` decimal(10, 2) NOT NULL CHECK (total >= 0),
  PRIMARY KEY (`id`),
  KEY `by_customer` (`customer_id`),
  CONSTRAINT `fk_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE "order_lines" ("order_id" bigint NOT NULL, product_id bigint NOT NULL, quantity int NOT NULL, PRIMARY KEY ("order_id", product_id));
CREATE TABLE products (id bigint NOT NULL, label text NOT NULL);
CREATE TABLE coupons (id int PRIMARY KEY, code varchar(20) UNIQUE);
CREATE TABLE invoices (id int PRIMARY KEY, order_id bigint NOT NULL UNIQUE REFERENCES orders);
ALTER TABLE ONLY products ADD CONSTRAINT products_pkey PRIMARY KEY (id);
ALTER TABLE order_lines ADD CONSTRAINT a FOREIGN KEY (order_id) REFERENCES orders(id), ADD CONSTRAINT b FOREIGN KEY (product_id) REFERENCES products(id);
