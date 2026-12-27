/** For the file with the modules that a site added. The build of the site writes the call of `connect`. */
export { connect } from "./added/connect.ts";
export { optionsOf } from "./added/options.ts";
export { Call, type GivenServices, Jobs, type Modules, Site } from "./added/services.ts";
export {
  defineAddedModule as defineModule,
  type InstallableModule as Module,
} from "./added/definition.ts";
