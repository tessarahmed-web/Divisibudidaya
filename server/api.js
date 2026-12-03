import { handleHarvestPayments } from "./harvest-payments.js";
import { handleMonitoring } from "./monitoring.js";
import { handleRegistry } from "./registry.js";

export function handleApi(request, { DB, BUCKET }, options) {
  const path = new URL(request.url).pathname;
  if (/^\/api\/harvest-payments(\/|$)/.test(path)) {
    return handleHarvestPayments(request, DB, options);
  }
  if (/^\/api\/(monitoring|seasons|inspections|inspection-photos|loans|harvests|harvest-receipts)(\/|$)/.test(path)) {
    return handleMonitoring(request, DB, BUCKET, options);
  }
  return handleRegistry(request, DB, { ...options, bucket: BUCKET });
}
