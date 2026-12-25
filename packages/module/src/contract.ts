export {
  call,
  calls,
  InCall,
  neededFor,
  needsCode,
  permissionsOf,
  type CallsOf,
  type Input,
  type Output,
  type StaffNeeds,
  type Tag,
} from "./calls/contract.ts";
export {
  type AnyOperations,
  type Contract,
  contract,
  type InputOf,
  type Operation,
  operation,
  type OperationsOf,
  type StaffOperationsOf,
} from "./operations/operation.ts";
export { job } from "./operations/job.ts";
export { decodeInput } from "./calls/dispatch.ts";
export { Problem, Refusal } from "./refusal.ts";
