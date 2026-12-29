import { defineModule } from "@repo/module/runtime";

import { salesReports } from "../contract/staff/sales.ts";
import { exportOrders, exportSales, showSales, showSalesOverTime } from "../staff/sales.ts";

export const { operations: sales } = defineModule(salesReports, {
  migrations: [],
  handlers: {
    sales: showSales,
    sales_over_time: showSalesOverTime,
    export_orders: exportOrders,
    export_sales: exportSales,
  },
});
