export const en = {
  merchantId: "The merchant ID (id_merchant) that mIPS sent when it opened your account.",
  entityId: "The entity ID (id_entity) from the same message.",
  operatorId: "The operator ID (id_operator) from the same message.",
  operatorPassword: "The operator's password (operator_password) from the same message.",
  username: "The user name for the API (Basic Auth) from the same message.",
  password: "The password for the API (Basic Auth) from the same message.",
  salt: "The salt for payment notices (IMN) from the same message.",
  cipherKey: "The cipher key for payment notices (IMN) from the same message.",
  currencies:
    "The three-letter codes for currencies your mIPS account accepts, separated by commas. Use only currencies with two decimal places, such as MUR and EUR.",
} as const;
