export function courseModel(engine, model) {
  const pg = engine === "postgres"
  const indexedColumns = model !== "document"
  const hasDocument = model !== "columns"
  const table = "courses_" + model
  const type = pg ? "jsonb" : "text"
  const object = pg ? "jsonb_build_object" : "json_object"
  const text = (key) =>
    pg ? `(data->>'${key}')` : `json_extract(data, '$.${key}')`
  const number = (key) => (pg ? `(${text(key)}::integer)` : text(key))
  const instructor = ["instructor", "integer", "n % 100"]
  const slug = ["slug", "text", "'course-' || n"]
  const published = [
    "published",
    "integer",
    "CASE WHEN n % 3 = 0 THEN 0 ELSE 1 END",
  ]
  const starts = ["starts", "integer", "10000 - n"]
  const fee = ["fee", "integer", "10000 + n"]
  const titleField = ["title", "text", "'Course ' || n"]
  const description = ["description", "text", "'Workshop ' || n"]
  const all = [
    instructor,
    slug,
    published,
    starts,
    fee,
    titleField,
    description,
  ]
  const doc = {
    columns: [],
    document: all,
    mixed: [titleField, description],
    grouped: [description],
  }[model]
  const columns = all.filter((field) => !doc.includes(field))
  const checks = doc.map(
    ([key, type]) =>
      (type === "integer" ? number(key) : text(key)) + " IS NOT NULL",
  )
  const schema = [
    "id integer PRIMARY KEY",
    ...columns.map(([key, type]) => `${key} ${type} NOT NULL`),
    ...(hasDocument
      ? [`data ${type} NOT NULL CHECK (${checks.join(" AND ")})`]
      : []),
    ...(indexedColumns
      ? []
      : [
          `instructor integer GENERATED ALWAYS AS (${number("instructor")}) ${pg ? "STORED" : "VIRTUAL"} NOT NULL`,
        ]),
    "FOREIGN KEY(instructor) REFERENCES instructors(id)",
  ]
  const seedFields = [
    "id",
    ...columns.map(([k]) => k),
    ...(hasDocument ? ["data"] : []),
  ]
  const seedValues = ["n", ...columns.map(([, , value]) => value)]
  if (hasDocument)
    seedValues.push(
      `${object}(${doc.map(([k, , value]) => `'${k}', ${value}`).join(",")})`,
    )
  const field = (key) => {
    if (columns.some(([k]) => k === key) || key === "instructor") return key
    return doc.find(([k]) => k === key)[1] === "text" ? text(key) : number(key)
  }
  const edit = (key, value) => {
    if (!hasDocument || columns.some(([k]) => k === key))
      return `${key}=${value}`
    return pg
      ? `data=jsonb_set(data, '{${key}}', to_jsonb(${value}))`
      : `data=json_set(data, '$.${key}', ${value})`
  }
  const title = pg ? "'Edited'::text" : "'Edited'"
  const taken = pg ? "'course-1'::text" : "'course-1'"
  return {
    table,
    create: [
      `CREATE TABLE ${table} (${schema.join(",")})${pg ? " WITH (fillfactor=75)" : ""}`,
      `WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<10000)
       INSERT INTO ${table}(${seedFields.join(",")}) SELECT ${seedValues.join(",")} FROM ids`,
      `CREATE UNIQUE INDEX ${table}_slug ON ${table}(${field("slug")})`,
      `CREATE INDEX ${table}_list ON ${table}(instructor,${field("published")},${field("starts")},id)`,
      `CREATE INDEX ${table}_price ON ${table}(${field("fee")})`,
    ],
    catalogue: `SELECT c.id AS course_id, ${field("title")} AS course_title, i.name AS instructor_name
      FROM ${table} c JOIN instructors i ON c.instructor=i.id
      WHERE c.instructor=7 AND ${field("published")}=1 ORDER BY ${field("starts")}, c.id LIMIT 10`,
    feeTotal: `SELECT sum(${field("fee")}) AS fees FROM ${table} WHERE ${field("published")}=1`,
    editTitle: `UPDATE ${table} SET ${edit("title", title)} WHERE id=9907`,
    badInstructor: `UPDATE ${table} SET ${edit("instructor", "999")} WHERE id=9907`,
    duplicateSlug: `UPDATE ${table} SET ${edit("slug", taken)} WHERE id=9907`,
    addReviewer: `ALTER TABLE ${table} ADD COLUMN reviewer integer ${indexedColumns ? "" : `GENERATED ALWAYS AS (${number("reviewer")}) ${pg ? "STORED" : "VIRTUAL"}`} REFERENCES instructors(id)`,
    setReviewer: `UPDATE ${table} SET ${indexedColumns ? "reviewer=23" : edit("reviewer", "23")} WHERE id=9907`,
    checkReviewer: `SELECT reviewer FROM ${table} WHERE id=9907`,
    indexTitle: `CREATE INDEX ${table}_title ON ${table}(${field("title")})`,
    updateSummary: `UPDATE ${table} SET ${edit("summary", pg ? "'One day'::text" : "'One day'")} WHERE id=9907`,
    newSummary: hasDocument
      ? []
      : [`ALTER TABLE ${table} ADD COLUMN summary TEXT`],
    addSummary: `UPDATE ${table} SET ${edit("summary", pg ? "'Two days'::text" : "'Two days'")} WHERE id=9907`,
    checkSummary: `SELECT ${hasDocument ? text("summary") : "summary"} AS summary FROM ${table} WHERE id=9907`,
  }
}
