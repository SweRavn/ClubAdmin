# Swish Handel — `se.swish.handel`

Swish payments with the club's own Swish Handel agreement (P3.6,
[ADR 0064](../../docs/adr/0064-payments.md)). The money goes straight to
the club's bank account; ClubAdmin never holds it.

## What the club sets up

A treasurer or club manager enables the plugin on the club's plugin page
and gives:

| Setting | Kind | |
| --- | --- | --- |
| `payeeAlias` | config | The club's Swish number (`123…`, ten digits). |
| `environment` | config | `production` (default) or `test` (the Merchant Swish Simulator). |
| `certificate` | secret | The club's Swish merchant certificate (PEM), from the bank's Swish certificate management. |
| `privateKey` | secret | Its private key (PEM, unencrypted). |
| `rootCa` | secret, optional | A CA to trust for Swish's servers (the simulator's root, for example); without it the system's CAs are used. |

Secrets are encrypted by the host, never shown again and can be replaced.
The host presents the certificate and key as a client certificate (mutual
TLS) on every call; the plugin itself only names them.

## How it works

- **Start** — `PUT /swish-cpcapi/api/v2/paymentrequests/{id}` with the
  host's payment ID as the instruction ID (32 upper-case hex). From the app
  no phone number is sent and Swish answers with a token: the payment's
  `appSwitchUrl` is `swish://paymentrequest?token=…`, which opens the Swish
  app. On the web the payer's number (`payerPhone`, declared data, used for
  that call only) is sent and the payer approves in their Swish app.
- **Status** — `GET /swish-cpcapi/api/v1/paymentrequests/{id}`. Swish's
  callbacks are not signed, so the host treats one as a hint and asks here;
  it also asks while a payment is pending, so a lost callback only delays.
  `CREATED` is pending, `PAID` paid (with Swish's payment reference and the
  amount, which the host compares with its own), `DECLINED`, `ERROR` and
  `CANCELLED` end the attempt.
- **Cancel** — a JSON Patch setting the status to `cancelled`.
- **Refund** — `PUT /swish-cpcapi/api/v2/refunds/{id}` from the club's
  Swish number to the original payment; `GET /swish-cpcapi/api/v1/refunds/{id}`
  until `PAID`.

Only Swedish kronor. The message Swish shows is the host's label (an
event's title), cut to Swish's 50 allowed characters; the plugin gets no
names. Swish's error codes become texts of the plugin (`swish.rf07`, …) in
sv, en and nb; unknown codes become `swish.error`. A 401, 403 or 5xx answer
throws, and the host reports the provider as unavailable.

## Tests

`src/swish.test.ts` replays recorded Swish Commerce API answers
(`src/recorded/`, in the shape the Merchant Swish Simulator gives) and runs
the plugin conformance suite against a small simulator. The host's mutual
TLS is tested in `apps/api/src/modules/plugins/tls-send.test.ts`.
