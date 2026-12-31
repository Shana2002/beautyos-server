# Database operations

Each POST runs on a checked installation in a single PostgreSQL transaction. Explicit public wrappers delegate to the corresponding salon routines. The web client sends a host-only cookie. Mobile sends a scoped bearer token. Both use the X-BeautyOS header.

| Original RPC | POST path | Transaction | Input |
|---|---|---|---|
| book_visit | /api/v1/operations/book_visit | salon.book_visit | request_key, visit |
| cash_overview | /api/v1/operations/cash_overview | salon.cash_overview | day |
| catalog_snapshot | /api/v1/operations/catalog_snapshot | salon.catalog_snapshot | {} |
| checkout_action | /api/v1/operations/checkout_action | salon.checkout_action | request_key, action, payload |
| checkout_settings | /api/v1/operations/checkout_settings | salon.checkout_settings | {} |
| close_drawer | /api/v1/operations/close_drawer | salon.close_drawer | request_key, payload |
| confirm_deposit | /api/v1/operations/confirm_deposit | salon.confirm_deposit | request_key, payload |
| count_drawer | /api/v1/operations/count_drawer | salon.count_drawer | request_key, payload |
| customer_visits | /api/v1/operations/customer_visits | salon.customer_visits | customer_id |
| day_schedule | /api/v1/operations/day_schedule | salon.day_schedule | day |
| decide_bill_correction | /api/v1/operations/decide_bill_correction | salon.decide_bill_correction | request_key, payload |
| dispatch_deposit | /api/v1/operations/dispatch_deposit | salon.dispatch_deposit | request_key, payload |
| drawer_status | /api/v1/operations/drawer_status | salon.drawer_status | {} |
| find_customers | /api/v1/operations/find_customers | salon.find_customers | search, mode |
| import_catalog | /api/v1/operations/import_catalog | salon.import_catalog | request_key, items |
| invite_target | /api/v1/operations/invite_target | salon.invite_target | employee |
| issue_invoice | /api/v1/operations/issue_invoice | salon.issue_invoice | request_key, payload |
| list_employees | /api/v1/operations/list_employees | salon.list_employees | {} |
| my_access | /api/v1/operations/my_access | salon.my_access | {} |
| open_drawer | /api/v1/operations/open_drawer | salon.open_drawer | request_key, opening |
| owner_report | /api/v1/operations/owner_report | salon.owner_report | day, monthly |
| owner_summary | /api/v1/operations/owner_summary | salon.owner_summary | {} |
| posting_result | /api/v1/operations/posting_result | salon.posting_result | request_key, operation, payload |
| price_queue | /api/v1/operations/price_queue | salon.price_queue | {} |
| record_expense | /api/v1/operations/record_expense | salon.record_expense | request_key, payload |
| record_stock | /api/v1/operations/record_stock | salon.record_stock | request_key, movement |
| refund_sale | /api/v1/operations/refund_sale | salon.refund_sale | request_key, payload |
| replace_payment | /api/v1/operations/replace_payment | salon.replace_payment | request_key, payload |
| request_bill_correction | /api/v1/operations/request_bill_correction | salon.request_bill_correction | request_key, payload |
| save_catalog_item | /api/v1/operations/save_catalog_item | salon.save_catalog_item | request_key, item |
| save_customer | /api/v1/operations/save_customer | salon.save_customer | request_key, profile |
| save_employee | /api/v1/operations/save_employee | salon.save_employee | request_key, profile |
| save_shop_settings | /api/v1/operations/save_shop_settings | salon.save_shop_settings | request_key, payload |
| set_availability | /api/v1/operations/set_availability | salon.set_availability | request_key, entry |
| set_bank_opening | /api/v1/operations/set_bank_opening | salon.set_bank_opening | request_key, payload |
| shop_settings | /api/v1/operations/shop_settings | salon.shop_settings | {} |
| stock_history | /api/v1/operations/stock_history | salon.stock_history | item_id |
| transaction_history | /api/v1/operations/transaction_history | salon.transaction_history | kind, search |
| verify_transfer | /api/v1/operations/verify_transfer | salon.verify_transfer | request_key, payload |
| visit_action | /api/v1/operations/visit_action | salon.visit_action | request_key, change |
