/** Every grant that is open. Name the time of the check, in Unix milliseconds, `input.now`. */
export const openGrants = `
  SELECT customer_id, resource, source FROM access_grants
  WHERE ended_at IS NULL AND starts_at <= (SELECT now FROM input)
    AND (ends_at IS NULL OR ends_at > (SELECT now FROM input))`;

export const supportReference = /^pk_[a-f0-9]{16}$/u;
