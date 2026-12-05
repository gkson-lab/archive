# Use openbot from your other devices, with Tailscale

openbot runs on one PC. With [Tailscale](https://tailscale.com) you can also:

- **open it on your phone, tablet or laptop**, wherever you are, while it keeps running on that PC
- **run the models on another PC**, say a desktop with a big graphics card, while you chat from a laptop

Tailscale is a private network between your own devices (a "tailnet"). Everything between them is encrypted with WireGuard, and the personal plan is free. openbot listens only on the PC's Tailscale address, so nothing is opened to your home network or the internet.

Your chats, memory and keys always stay on the PC running openbot. Other devices only show them.

- [1. Install Tailscale on each device](#1-install-tailscale-on-each-device)
- [2. Turn on remote access in openbot](#2-turn-on-remote-access-in-openbot)
- [3. Pair your phone or laptop](#3-pair-your-phone-or-laptop)
- [4. Run the models on another PC (optional)](#4-run-the-models-on-another-pc-optional)
- [Why plain http is fine here](#why-plain-http-is-fine-here)
- [Keeping it safe](#keeping-it-safe)
- [If something doesn't work](#if-something-doesnt-work)

## 1. Install Tailscale on each device

1. Install Tailscale from [tailscale.com/download](https://tailscale.com/download) on the PC that runs openbot and on every device you want to use it from. Phones get it from the App Store or Google Play.
2. Sign in with **the same account** on all of them.
3. In the Tailscale app, check that each device shows as connected.

New tailnets have MagicDNS on, which gives every device a name like `laptop.tail1234.ts.net`. openbot works without it too, using the `100.x.y.z` addresses instead.

## 2. Turn on remote access in openbot

On the PC that runs openbot:

1. Open **Phone & other PCs**: the phone icon near the bottom of the rail on the left.
2. **Tailscale on this PC** should say **Connected**. If it doesn't, see [If something doesn't work](#if-something-doesnt-work).
3. Switch on **Let my other devices use openbot**.

openbot now listens on this PC's Tailscale address, on port 4848. The screen shows the addresses to open (the name first, then the `100.x` address) and an **access key**. The phone icon in the rail gets a small grid of dots, which lights up once.

The first time, the system may ask about network access:

- **Windows:** it may ask whether openbot's engine (`openbot-engine`) may use the network. Choose **Allow**.
- **macOS:** if the firewall is on, it asks whether to accept incoming connections. Choose **Allow**.

## 3. Pair your phone or laptop

**With the camera (easiest):**

1. On **Phone & other PCs**, press **Show the pairing code**.
2. Scan it with the other device's camera.
3. openbot opens in the browser, already paired.

The key travels after the `#` in the address, so the browser never sends it over the network. The page keeps it on that device and removes it from the address bar.

**By hand:** on the other device, type one of the addresses from **Phone & other PCs** into the browser, like `http://laptop.tail1234.ts.net:4848`. When it asks, paste the access key.

Each device pairs once. To unpair one, open openbot on it and press **Forget this device** on its **Phone & other PCs** screen.

## 4. Run the models on another PC (optional)

Use this when another PC has the better graphics card. Chats, memory and keys stay where openbot runs; only the model's work moves.

### On the PC with the graphics card

1. Install [Ollama](https://ollama.com/download) and Tailscale, and sign in to the same tailnet.
2. Download a model there, for example `ollama pull qwen3:4b-instruct`.
3. Let Ollama answer other devices. By default it only answers its own PC. If your Ollama app has **Settings → Expose Ollama to the network**, switch that on and skip the rest of this step. Otherwise, set `OLLAMA_HOST` to `0.0.0.0:11434`:

   **Windows**
   1. Quit Ollama from the taskbar.
   2. Search the Start menu for **Edit environment variables for your account**.
   3. Add a new variable named `OLLAMA_HOST` with the value `0.0.0.0:11434`, then press **OK**.
   4. Start Ollama again from the Start menu.

   **macOS**
   1. Run this in Terminal:
      ```bash
      launchctl setenv OLLAMA_HOST "0.0.0.0:11434"
      ```
   2. Quit Ollama from the menu bar and open it again.

   This lasts until the Mac restarts, so run it again after a restart.

   **Linux**
   1. Open the service settings:
      ```bash
      sudo systemctl edit ollama.service
      ```
   2. Add these lines, then save:
      ```ini
      [Service]
      Environment="OLLAMA_HOST=0.0.0.0:11434"
      ```
   3. Restart Ollama:
      ```bash
      sudo systemctl daemon-reload
      ```
      ```bash
      sudo systemctl restart ollama
      ```

`0.0.0.0` makes Ollama answer on your home network too, and Ollama has no password. On a network you trust that's usually fine. To keep it on the tailnet only, use that PC's Tailscale address in place of `0.0.0.0`; `tailscale ip -4` prints it. The catch: if Ollama starts before Tailscale (at boot, say), it can't open that address. If that happens, restart Ollama once Tailscale is connected.

### On the PC that runs openbot

1. Open **Models**.
2. Under **Or another PC's Ollama**, press **Find on my tailnet**. openbot asks each device on your tailnet whether Ollama answers on port 11434, and lists the ones that do.
3. Press **Use it** next to the right one.

You can also type the address yourself, like `http://desktop.tail1234.ts.net:11434`, then press **Check** and **Use it**.

The top of Models then says where the models run, and the phone icon in the rail shows its grid of dots. To go back, press **Use this PC** in the same section.

## Why plain http is fine here

The addresses start with `http://`, not `https://`. That's fine on a tailnet:

- **Nobody in between can read it.** Tailscale encrypts all traffic between your devices with WireGuard, end to end, before it leaves the device.
- **Only your devices can reach it.** openbot listens only on the Tailscale address.
- **A web page can't sneak in.** openbot refuses requests addressed to any name other than a Tailscale address or name, which stops a website from pointing its own name at your PC.
- **Every request needs the key**, even from inside your tailnet.

## Keeping it safe

- **Keep the access key to yourself.** Anyone who has it and is on your tailnet can use your openbot.
- **Lost a phone, or shared the key by mistake?** Press **New key** on **Phone & other PCs**. Every paired device is shut out until you pair it again.
- **Sharing your tailnet** (Tailscale's device sharing, or inviting people) lets those people reach your PC's address. They still need the key.
- **To stop all of it**, switch off **Let my other devices use openbot**. openbot stops listening on the Tailscale address at once.

## If something doesn't work

**Tailscale on this PC says "Not installed"**
openbot looks for Tailscale's `tailscale` tool on the PATH and in the usual places: `C:\Program Files\Tailscale\`, `/Applications/Tailscale.app` and Homebrew. Install Tailscale, then restart openbot.

**It says "Needs you to sign in" or "Not connected"**
Open the Tailscale app and sign in, or connect.

**The phone can't open the address**
- Check that Tailscale is connected on the phone (its VPN switch is on).
- Try the `100.x` address in place of the name, in case MagicDNS is off.
- On Windows, check Windows Security → Firewall & network protection → **Allow an app through firewall**, and make sure openbot (or `bun.exe`) is allowed.

**The page says "Open openbot by its Tailscale address or name."**
You used another address, like the PC's home-network IP. Use one of the addresses shown on **Phone & other PCs**.

**openbot says "Port 4848 is used by another program"**
Pick another port on **Phone & other PCs**, under **Port**.

**Find on my tailnet finds nothing**
- On the PC with the graphics card, Ollama still answers only itself (see [step 4](#4-run-the-models-on-another-pc-optional)), or its firewall blocks port 11434.
- On Windows, allow Ollama through the firewall the same way as above.
- Check that the PC is on and connected in the Tailscale app.
