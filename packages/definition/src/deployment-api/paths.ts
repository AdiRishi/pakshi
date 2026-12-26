/** Where a Runtime takes orders at its own address, from whoever has a deployer's key. */
export const deployPath = "/deploy";

/** Where a deployment and a rollback make a release live. The site's object looks at it too. */
export const activatePath = `${deployPath}/activate`;

/** What staff ask at the Runtime's address. `pakshi import` asks the same under `deployPath`. */
export const staffCallPath = "/staff/call";
export const staffUploadPath = "/staff/uploads/:id/:number";
/** What a browser asks before somebody has signed in. */
export const staffSignInPath = "/staff/sign-in";

/** What only a simulated Runtime has. */
export const simulationPath = "/simulation";
export const studioPath = `${simulationPath}/studio`;

/** The site passes this on to the Runtime, which answers with the props of the site's binding. */
export const whichReleasePath = "/pakshi/release";
