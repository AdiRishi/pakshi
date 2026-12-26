import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as Redacted from "effect/Redacted";

import { WithLogin } from "./access.ts";
import { CloudApi } from "./api.ts";

/** Every call of the Cloud site at this address, as whoever has the login. */
export const openCloudSite = (address: string, login: Redacted.Redacted | null) =>
  HttpApiClient.make(CloudApi, {
    baseUrl: address,
    transformClient: HttpClient.mapRequest(
      HttpClientRequest.setHeader(commandVersionHeader, String(commandVersion)),
    ),
  }).pipe(
    Effect.provide(
      HttpApiMiddleware.layerClient(WithLogin, ({ next, request }) =>
        next(login ? HttpClientRequest.bearerToken(request, login) : request),
      ),
    ),
  );
export type CloudSite = Effect.Success<ReturnType<typeof openCloudSite>>;
