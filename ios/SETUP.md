# iPhone setup

You need two things from the Mac before you start:

- **App address:** `https://YOUR-WORKER.workers.dev` (filled in after the first deploy)
- **Secret key:** the contents of the `.api-key` file in the project folder. Copy it with:

  ```bash
  pbcopy < .api-key
  ```

  If Universal Clipboard is on, you can then paste it straight on the iPhone. Otherwise AirDrop the file to yourself. Don't send the key through chat apps or email.

## 1. Put the app on your home screen

1. Open the app address in **Safari** on the iPhone.
2. Paste the secret key and tap **Continue**.
3. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
4. Open **Spends** from the home screen. It asks for the key once more (the home-screen app keeps its own storage); paste it again.

## 2. "Add spend" with Siri

1. Open the **Shortcuts** app and tap **+**.
2. Tap the name at the top and rename it to **Add spend**. This name is what you say to Siri.
3. Add the action **Dictate Text**. Leave "Stop Listening" on **After Pause**.
4. Add the action **Get Contents of URL**, then tap the arrow to expand it:
   - **URL:** `https://YOUR-WORKER.workers.dev/api/spend`
   - **Method:** POST
   - **Headers:** add one. Key `Authorization`, value `Bearer ` followed by your secret key (one space after "Bearer").
   - **Request Body:** JSON. Add one field of type **Text**, key `text`, value: pick the **Dictated Text** variable.
5. Add the action **Get Dictionary Value**. Set it to get the **Value** for key `say` from **Contents of URL**.
6. Add the action **Speak Text** and give it the **Dictionary Value**.
7. Tap **Done**.

Try it: say **"Hey Siri, add spend"**, wait for the prompt, then say **"400 cigarettes UPI"**. Siri should answer with something like "Logged ₹400, Smoking, UPI. ₹6,200 left this month."

What you can say:

- Always include the amount as a number: "400", "1200", "99.50".
- Say how you paid: "UPI", "cash", "credit card", or "credit card on UPI". If you say nothing, it is logged as UPI.
- Everything else becomes the item: "10 paid with cash for biscuits" is logged as ₹10, biscuits, Cash.

## 3. One-tap presets for things you buy often

1. In **Shortcuts**, press and hold **Add spend** and tap **Duplicate**.
2. Rename the copy, for example **Biscuits 10**.
3. Delete the **Dictate Text** action and add a **Text** action in its place containing the sentence, for example `10 biscuits cash`.
4. In **Get Contents of URL**, set the `text` field to that **Text** variable.
5. Optional: replace **Speak Text** with **Show Notification** if you want it silent.
6. Tap the share icon at the bottom, then **Add to Home Screen**.

Repeat for each repeat purchase.

## 4. The home-screen widget

1. Install **Scriptable** from the App Store (free).
2. Open Scriptable, tap **+**, and paste the whole contents of `ios/widget.js`.
3. At the top of the script, replace the address in `URL_BASE` with your app address and `PASTE-KEY-HERE` with your secret key.
4. Tap the script's name at the top and rename it to **Spends**. Tap the play button once to check it shows your numbers.
5. Go to the home screen, press and hold an empty area, tap **Edit**, then **Add Widget**. Pick **Scriptable**, the **small** size, and add it.
6. Tap the new widget while it is still jiggling, set **Script** to **Spends**, and set **When Interacting** to **Open URL**.

iOS decides when widgets refresh, usually every 15 minutes or so, so the number can lag a spend you just logged. Opening the app always shows the current figure.

## 5. If the key leaks or you want a new one

On the Mac, in the project folder:

```bash
openssl rand -hex 32 | tr -d '\n' > .api-key
```

```bash
npx wrangler secret put API_KEY < .api-key
```

Then paste the new key in three places: the app (it will ask on the next open), the `Authorization` header of each Shortcut, and the `KEY` line in the Scriptable script.
