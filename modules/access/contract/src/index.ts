/** Bind the time of the access check in Unix milliseconds at ?2. */
export const activeGrants = `
  SELECT customer_id, resource, checkout_id
  FROM access_purchases WHERE refunded_at IS NULL
  UNION ALL
  SELECT customer_id, resource, checkout_id
  FROM access_memberships WHERE revoked_at IS NULL AND starts_at <= ?2 AND ends_at > ?2`;
