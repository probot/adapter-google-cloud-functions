## Google Cloud Function Handler for Probot

A [Probot](https://github.com/probot/probot) extension to make it easier to run your Probot Apps in Google Cloud Functions.

## Usage

```shell
$ npm install @probot/serverless-gcf
```

```javascript
// handler.js
import { createCloudFunction, createProbot } from '@probot/adapter-google-cloud-functions'
import appFn from './index.js'

export const probot = createCloudFunction(appFn, {
  probot: createProbot()
})
```

The app is loaded once when `createCloudFunction()` is called, so event handlers are not registered twice when an instance is reused. All of Probot's exports are re-exported from this package, matching the [AWS Lambda](https://github.com/probot/adapter-aws-lambda-serverless) and [Azure Functions](https://github.com/probot/adapter-azure-functions) adapters.

The previous `serverless(appFn)` export still works but is deprecated. It creates the Probot instance on the first request, also accepts a module path string, and retries initialization if loading the app fails.

This package is ESM-only and requires Probot 14 and Node.js `^20.18.0 || >= 22.0.0`. CommonJS handlers can still load it with `require()` on Node.js versions that support `require(esm)`.

## Configuration
This package moves the functionality of `probot run` into a handler suitable for usage on Google Cloud Functions. Follow the documentation on [Environment Configuration](https://probot.github.io/docs/configuration/) to setup your app's environment variables. You can add these to `.env`, but for security reasons you may want to use the [gcloud cli](https://cloud.google.com/sdk/gcloud/) or [Serverless Framework](https://github.com/serverless/serverless) to set Environment Variables for the function so you don't have to include any secrets in the deployed package.

Set `WEBHOOK_SECRET` to the webhook secret configured for your GitHub App. Deliveries are verified using the `x-hub-signature-256` header and Google Cloud Functions' `request.rawBody` buffer before being dispatched to your app. Local emulators must also provide the original request bytes in `request.rawBody`; a parsed or reserialized JSON body is not sufficient for signature verification.

Configuration is read by Probot's `createProbot()` using its standard environment configuration, without adapter-specific overrides.

The handler returns:

- HTTP 200 with `{ "ok": true }` after successful processing.
- HTTP 400 with `{ "error": "Missing required headers: ..." }` when `X-GitHub-Delivery`, `X-GitHub-Event`, or `X-Hub-Signature-256` is missing.
- HTTP 500 with `{ "error": "Webhook processing failed" }` for app loading, signature verification, or app handler errors. Error details are logged server-side rather than returned to the caller.

## Differences from `probot run`

#### Local Development
Since GCF functions do not start a normal node process, the best way we've found to test this out locally is to use [`serverless-offline`](https://github.com/dherault/serverless-offline). This plugin for the serverless framework emulates AWS Lambda and API Gateway on your local machine, allowing you to continue working from `https://localhost:3000/probot` before deploying your function.

#### Long running tasks
Some Probot Apps that depend on long running processes or intervals will not work with this extension. This is due to the inherent architecture of serverless functions, which are designed to respond to events and stop running as quickly as possible. For longer running apps we recommend using [other deployment options](https://probot.github.io/docs/deployment).

#### Only responds to Webhooks from GitHub
This extension is designed primarily for receiving webhooks from GitHub and responding back as a GitHub App. If you are using [HTTP Routes](https://probot.github.io/docs/http/) in your app to serve additional pages, you should take a look at [`serverless-http`](https://github.com/dougmoscrop/serverless-http), which can be used with Probot's [express server](https://github.com/probot/probot/blob/master/src/server.ts) by wrapping `probot.server`.
