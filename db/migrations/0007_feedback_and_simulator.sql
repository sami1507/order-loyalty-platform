-- Existing orders keep their payment method. Only explicitly numbered test orders can simulate a charge.
alter table orders add column rating smallint check (rating is null or (rating between 1 and 5 and status = 'completed'));
alter table orders drop constraint orders_payment_method_check;
alter table orders add constraint orders_payment_method_check check (
  payment_method = 'cash_on_pickup' or
  (payment_method = 'simulated' and code like 'TEST-%' and payment_status in ('paid','refunded'))
);
