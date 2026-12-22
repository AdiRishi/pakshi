export const projectSchema = [
  `CREATE TABLE projects(
      id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, created_by TEXT NOT NULL,
      claim_code TEXT UNIQUE, offered_by TEXT, expires INTEGER,
      maintainer TEXT
    )`,
  `CREATE TRIGGER clear_old_access AFTER UPDATE OF organization_id ON projects BEGIN
      DELETE FROM project_admins WHERE project_id=OLD.id;
      DELETE FROM site_editors WHERE site_id=OLD.id;
    END`,
  "CREATE TABLE project_admins(project_id TEXT NOT NULL,member_id TEXT NOT NULL,PRIMARY KEY(project_id,member_id))",
]

export async function createProject(db, organization, user) {
  if (!organization) {
    const { results } = await db
      .prepare("SELECT organizationId FROM member WHERE userId=? LIMIT 2")
      .bind(user)
      .all()
    if (results.length !== 1) return new Response(null, { status: 409 })
    organization = results[0].organizationId
  }
  const id = crypto.randomUUID()
  const [created] = await db.batch([
    db
      .prepare(
        `INSERT INTO projects(id,organization_id,created_by)
         SELECT ?,organizationId,userId FROM member WHERE organizationId=? AND userId=?`,
      )
      .bind(id, organization, user),
    db
      .prepare(
        `INSERT INTO project_admins(project_id,member_id)
         SELECT ?,id FROM member WHERE organizationId=? AND userId=?`,
      )
      .bind(id, organization, user),
  ])
  if (!created.meta.changes) return new Response(null, { status: 403 })
  return Response.json({ id }, { status: 201 })
}

export async function checkDeployment(db, auth, headers, user, site, preview) {
  const target = await db
    .prepare(
      `SELECT s.organization_id AS organization, s.maintainer AS maintainer, m.id AS membership, a.member_id AS projectAdmin
       FROM projects s LEFT JOIN member m ON m.organizationId=s.organization_id AND m.userId=?
       LEFT JOIN project_admins a ON a.project_id=s.id AND a.member_id=m.id
       WHERE s.id=?`,
    )
    .bind(user, site)
    .first()
  if (preview && target?.maintainer === user) return new Response(null)
  if (!target?.membership) return new Response(null, { status: 403 })
  if (target.projectAdmin) return new Response(null)
  const permission = await auth.api.hasPermission({
    headers,
    asResponse: true,
    body: {
      organizationId: target.organization,
      permissions: { project: ["deploy"] },
    },
  })
  if (!permission.ok) return permission
  return new Response(null, {
    status: (await permission.json()).success ? 200 : 403,
  })
}

export async function offerProject(db, user, project) {
  const code = crypto.randomUUID()
  const offered = await db
    .prepare(
      `UPDATE projects
     SET claim_code=?, offered_by=sender.id, expires=unixepoch()+86400
     FROM member sender
     WHERE projects.id=? AND sender.organizationId=projects.organization_id
       AND sender.userId=? AND sender.role='owner'
     RETURNING id`,
    )
    .bind(code, project, user)
    .first()
  if (!offered) return new Response(null, { status: 403 })
  return Response.json({ code }, { headers: { "cache-control": "no-store" } })
}

export async function acceptProject(
  db,
  user,
  { code, organization, keepDeveloper = false },
) {
  if (
    typeof code !== "string" ||
    typeof organization !== "string" ||
    typeof keepDeveloper !== "boolean"
  )
    return new Response(null, { status: 400 })
  const project = await db
    .prepare(
      `UPDATE projects SET organization_id=recipient.organizationId,
       maintainer=CASE WHEN ? THEN sender.userId ELSE NULL END,
       claim_code=NULL, offered_by=NULL, expires=NULL
     FROM member sender, member recipient
     WHERE claim_code=? AND expires>unixepoch()
       AND sender.id=projects.offered_by AND sender.role='owner'
       AND sender.organizationId=projects.organization_id
       AND recipient.organizationId=? AND recipient.userId=? AND recipient.role='owner'
       AND recipient.organizationId<>projects.organization_id
     RETURNING id`,
    )
    .bind(Number(keepDeveloper), code, organization, user)
    .first()
  return project ? Response.json(project) : new Response(null, { status: 409 })
}
