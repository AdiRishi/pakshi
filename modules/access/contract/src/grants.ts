/** Every grant that is open. Name the time of the check, in Unix milliseconds, `input.now`. */
export const activeGrants = `
  SELECT customer_id, resource, checkout_id
  FROM access_purchases WHERE refunded_at IS NULL
  UNION ALL
  SELECT customer_id, resource, checkout_id
  FROM access_memberships WHERE revoked_at IS NULL
    AND starts_at <= (SELECT now FROM input) AND ends_at > (SELECT now FROM input)`;

export const supportReference = /^pk_[a-f0-9]{16}$/u;
