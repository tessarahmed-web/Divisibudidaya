/// <reference types="vite/client" />

declare module "virtual:simulation" {
  export function simulate(request: object, user: object, storage: Storage, key: string): { status: number; data: unknown };
}
