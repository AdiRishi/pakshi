declare module "bun:sqlite" {
  export class Database {}
}
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
  }
}
declare module "node:sqlite" {
  export class DatabaseSync {}
}
