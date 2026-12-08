# Set up five-minute price alerts

**Already deployed the Worker and saved its secrets?** Skip to
[Pair the phone](#3-pair-the-phone). Updating the dashboard leaves the Worker
and its credentials in place.

Use a private computer for the one-time setup. After deployment the computer
can sleep. Cloudflare runs the checks without an AI session. Alpaca Basic covers
IEX trades only. A trade on another venue can go unseen. A notification means a
price was observed. It cannot verify order status, account limits or a fill.

## 1. Prepare the two free accounts

- In [Cloudflare](https://dash.cloudflare.com/), verify **Workers Free**, choose
  your workers.dev subdomain if asked and check that `apex-private-prices` is
  unused. Stop if asked to upgrade. The setup asks you to confirm the plan.
  It cannot verify billing for you.
- Create or use an [Alpaca Paper Only account](https://docs.alpaca.markets/docs/paper-trading)
  on Basic. In the **Paper** dashboard generate a dedicated API key and keep the
  secret in a private password manager. The key ID should start with `PK`.
  A paper key may also permit simulated trades. This Worker uses only the market
  data endpoint. Never give it live brokerage keys or a Robinhood login.
- Install [Node.js LTS](https://nodejs.org/) with npm, version 22.12 or later.
  Download the reviewed Portfolio Dashboard release as a ZIP from GitHub and
  extract it. Keep the whole folder together because the Worker imports shared
  code. Use a clean copy with no local environment files.

## 2. Deploy from your computer

On Windows you can open **producer → price-alerts → Setup-Windows.cmd** in the extracted folder. This runs the setup below.

For manual setup, open the extracted folder containing `index.html`, type `powershell`
in File Explorer's address bar and press Enter. On macOS open Terminal in that
folder. Stop screen sharing or terminal recording first.

```sh
node producer/price-alerts/setup.mjs
```

1. The helper downloads the pinned Cloudflare CLI via npm. Complete the browser
   sign-in and review the requested permissions. Copy the intended account ID
   from the list into the terminal. Type `FREE` after checking the plan and name.
2. Enter a contact email for the push provider and paste the **Paper** key ID
   and secret separately when prompted. Press Enter after each. Hidden fields
   show no characters. The helper uses the CLI's
   [secret upload](https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret-bulk)
   through standard input. Keep all secrets out of the repository, chat,
   screenshots and command arguments.
3. Save the HTTPS address of your own Worker from Cloudflare's overview and the
   one-use pairing code shown in the terminal. To move the code to the iPhone,
   save it temporarily in your own synced password manager. Close the terminal
   window, clear any copied code and remove the temporary entry after pairing.
   The Worker creates and keeps its own push signing keys.

## 3. Pair the phone

1. Open Portfolio Dashboard from the iPhone Home Screen and unlock it. The top
   bar must show **v292 or later**. Tap the version number to check for updates.
   When an update is ready, close all Portfolio tabs and the Home Screen app,
   then reopen the app and check the version again.
2. Tap **Apex** in the bottom bar, then **Actions**. If the **Apex** card is
   collapsed, tap its heading. Tap **Price alerts** near the top of that card.
   In v292 it is a small text button. From v293 it has a bell. If privacy mode
   hides setup, turn it off in private.
3. If this phone is unpaired, enter your Worker's HTTPS address and its existing
   one-time code. Use only the address ending in `.workers.dev`. In v293 the
   app counts the 43 characters for you. If you need a replacement, follow
   [Create a replacement code on the phone](#create-a-replacement-code-on-the-phone).
   Tap **Pair this device**, then **Allow notifications**. If already paired,
   use **Refresh** to check this device.
4. Before activating live alerts, tap **Send a test** once. Close the dashboard
   and look for **Portfolio alert test**. Open the notification, unlock if
   prompted and tap **I received the test** only if it arrived. Use **Refresh**
   if needed. The earlier Claude test used a different channel.

Leave the existing hourly sender in place during verification. Confirm that a
regular-session check has run and review any coverage gaps. Follow the
[activation and rollback instructions](README.md) before changing senders.
A successful deployment or test alone leaves live price pushes disabled.

## Create a replacement code on the phone

Use this only if the old code is missing, invalid or already used. A valid
format alone cannot confirm a match. The Worker compares the code exactly.

1. In **Price alerts** on v293 or later, tap **Generate a new code**. Your
   phone fills the field locally. Tap **Copy code for Cloudflare**. The app
   does not save a copy. Keep the dialog open and keep the code out of chat,
   screenshots and URLs.
2. In Cloudflare, open **Workers & Pages → your Worker → Settings → Variables
   and Secrets**. For the production **PAIR_CODE** Secret choose **Edit → Rotate**.
   Paste the copied code and choose **Deploy**. Leave the other secrets unchanged. Generating
   a code on the phone alone does not change Cloudflare.
3. Return to Portfolio. If the app reloaded, paste the same code into **Pairing
   code**. Tap **Pair this device** and clear the clipboard. Pairing replaces
   any previous device. Continue with the notification test above.

If you see **403**, check the address and that the matching secret was
deployed. **409** means this code was already used. Generate and deploy a
fresh one. If local storage failed, resolve that first, then replace the code.

## Replace a phone or recover a lost code

As an alternative to the phone method, run this from the same project folder
for the existing Worker.

```sh
node producer/price-alerts/setup.mjs --rotate-pair
```

This replaces only the pairing secret. Redeeming the new code invalidates the
previous device token. The old device can remain active until redemption. If a
device is lost or compromised, disable sending first using the rollback
instructions. Pair the replacement, test receipt and repeat the activation
checks.

If deployment succeeded but the secret upload failed, inspect **Workers &
Pages → apex-private-prices → Settings → Variables and Secrets**. Restore any
missing `ALPACA_KEY`, `ALPACA_SECRET` and `VAPID_SUBJECT` as **Secret** values.
Use `mailto:your-address` for the contact value. Then rotate the pairing code.
Use the same settings to replace an expired paper key. If a key leaked, revoke
it at Alpaca first. Preserve the private Durable Object and its alert history.
