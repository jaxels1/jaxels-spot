# jaxels PC simulator

The PC simulator runs on your computer and opens in a browser at `http://localhost:8080`. It includes the approved boot animation, live procedural eyes, and the companion controls. The default **Local demo** can show and save eyes, set timers, and respond to a few commands with no API key or model download.

## Start the simulator

Extract the ZIP. Open a terminal inside `pc-simulator`, the folder containing `server.mjs`. Use Node.js 24 LTS or newer. Chrome or Edge is the simplest starting point for browser speech, microphone capture, and speaker selection. [Node.js installers](https://nodejs.org/en/download)

### Windows (PowerShell)

If `node -v` is unavailable or shows a version below 24, install Node.js and reopen PowerShell.

```powershell
winget install --id OpenJS.NodeJS.LTS --exact
```

From the simulator folder, start the server.

```powershell
node -v
powershell -NoProfile -ExecutionPolicy Bypass -File .\run-pc.ps1
# Open this in a second PowerShell window, or paste the URL into your browser.
Start-Process http://localhost:8080
```

### macOS

Install Node.js using the [macOS installer](https://nodejs.org/en/download) or, if you already use Homebrew, run the following. [Homebrew node@24](https://formulae.brew.sh/formula/node@24)

```sh
brew install node@24
export PATH="$(brew --prefix node@24)/bin:$PATH"
```

From the simulator folder, start the server.

```sh
node -v
sh ./run-pc.sh
# In a second Terminal window, or paste this URL into your browser.
open http://localhost:8080
```

### Linux

If you need Node.js 24, these commands install it via nvm. If `nvm` is already installed, start at `nvm install 24`. [nvm installation](https://github.com/nvm-sh/nvm#installing-and-updating)

```sh
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh -o /tmp/jaxels-nvm-install.sh
bash /tmp/jaxels-nvm-install.sh
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
. "$NVM_DIR/nvm.sh"
nvm install 24
nvm use 24
```

From the simulator folder, start the server.

```sh
node -v
sh ./run-pc.sh
# In a second terminal window, or paste this URL into your browser.
xdg-open http://localhost:8080
```

The core simulator has no npm packages to install. Leave its terminal open while using it. Press **Ctrl+C** to stop it. To choose another port, set `JAXELS_PORT` before launching and use the URL printed in the terminal. The app binds to loopback, so the companion page is available on this PC.

## First run

1. In **Eye Studio**, enable **Let the AI Create Its Own Animations**, then send `Invent moon and star eyes and save as night sky` in **Talk**. The demo displays its built-in Moon and Star design and saves a copy named `night_sky`.
2. Open **Eye Studio**. Choose `night sky` in the library. Change a shape, height, or color and watch the face. The JSON editor accepts timed eye keyframes and clipped vector effects. **Test composed animation and return** plays a sample, then restores the current idle or system state. The AI setting defaults to built-in presets and does not affect manual Studio previews. Enter a new name and select **Save** to keep a second copy.
3. Open **Voice**. Choose **Find devices**, allow microphone permission, and select your microphone and speaker. Choose **Test speaker**. Playback device selection depends on browser support. The browser's **System voice** follows the OS default output. The browser speech recognizer may also use the system microphone and an online recognition service. A server recognizer or Vosk uses the mic selected in the app.
4. Click **Push to talk**, speak a command, and click **Finish speaking**. You can also focus the face and hold Space. Tap the face or select **Stop** to interrupt a reply. Try petting by dragging across the face, swipe down for quick settings, or lower **Ambient light** to try Night mode.

## How the AI controls the eyes

These tools are always available to the model. The Eye Studio setting only adds `compose_animation` and access to saved expressions.

| Tool | What it does |
| --- | --- |
| `set_expression` | Shows one of the 16 sculpted expressions. `intensity` runs from 0 (neutral) through 1 (as designed) to 1.5 (exaggerated). `gaze_x` and `gaze_y` aim the look from −1 to 1, with positive values meaning right and up. `mirror` swaps the sides. |
| `perform_sequence` | Plays up to eight expressions in order, for example confused, then curious, then happy. Each step has its own duration and tuning. Each built-in keeps its own micro-motion. |
| `eye_gesture` | Layers a short beat over the current face: `blink`, `double_blink`, `wink_left`, `wink_right`, `look`, `nod`, `shake`, `squint`, `widen`, `roll_eyes`, `hop`, `tilt`, `laugh`, `droop`, `beat`, `ponder` (squished eyes that dart while thinking) or `eager` (an enthusiastic double nod). Gestures skip system visuals such as Thinking and Volume. |
| `os_morph` | Plays a built-in system visual. |

### Live performance while it talks

jaxels answers directly. The text model and realtime voice may use one short filler, such as “Hmm,” or “Let me see,”, only when they genuinely need a moment, for example right before a tool call. If the model calls a slow tool without saying anything, the server speaks a short line such as “One sec, checking.” for it. To change the wording, edit `hesitationPrompt` and the stall lines in `lib/tools.mjs`.

Every reply is acted, in three layers:

1. **Inline cues from the model.** The text model may write invisible cues such as `[[ponder]] Hmm, [[eager]] let me check.` right before the words they belong to. It is told to use them sparingly, usually one feeling near the start. A feeling cue (`[[curious]]`, `[[sad 0.4]]`) plays at 70% strength unless the model gives an intensity, and holds until the next feeling. A beat cue (`[[wink]]`, `[[laugh]]`, `[[raise]]`, `[[look left]]`) plays once. The server strips cues from the text and the voice.
2. **Automatic reactions.** `public/performance.mjs` behaves like a speaker, not a keyword trigger. It glances away as a thought starts, flashes its eyebrows or nods on stressed words, nods to land a statement, tilts on a question and gives small knowing nods on hedges such as “mostly”. A thinking squish comes only with a real filler at the start. Expressive moves do not repeat within about 2.4 seconds. A new feeling needs about 1.3 seconds before the next can replace it. Each reply gets its own energy, and a model cue always wins over an automatic reaction.
3. **Work and results.** Weather, search, Home Assistant, webhooks and the camera show the working face, which waits until the spoken acknowledgement finishes. If the model says nothing first, the eyes still think, then commit. Clear weather shows the sun and rain shows rain before the answer.

With a voice on, reactions are synced to the voice. The browser voice reports each word as it starts. Cloud voices are tracked by playback position. Each cue and word reaction plays on the word being spoken.

A feeling while talking is a tint: the face stays calm with a slow bob and natural blinks, a change of feeling hides behind a blink, and the meaningful motion comes from the reactions above. Without a feeling, the eyes swell gently with the voice and blink as people do while talking.

### Between replies

The eyes stay present when nobody is talking:

- **Typing.** While you type, they look toward the message box, wherever the layout puts it, and read along as the line grows. When you pause, they look back up at you.
- **What you send.** Your message gets a reaction of its own the moment you send it. A greeting, or starting with its name, gets an eyebrow flash. Thanks gets a nod, bad news a soft droop, good news a little hop and a question a tilt. Most messages get none.
- **End of a reply.** jaxels holds eye contact as it finishes. If it asked you something, it waits with a held, curious tilt for about five seconds.
- **Afterglow.** The reply's feeling lingers faintly in the idle face and fades over 6–22 seconds, depending on the feeling. Sadness lingers longest and surprise shortest.
- **Idle life.** The gaze is procedural, never a loop: mostly eye contact, with glances of varied direction and length. Blinks often come with a long gaze shift. The eyes breathe very slightly.
- **Fidgets.** Every 18–40 seconds jaxels does something small, such as a look around, a curious tilt or a slow, content blink. After a long quiet it gets sleepier, and typing or hovering wakes it with a sleepy double blink.
- **Your pointer.** Moving the pointer over the device makes the eyes follow it for a moment. Clicking the face pets it, and a contented happy trace lingers for about 10 seconds.
- **Listening and interruptions.** While you speak, a pause after a stretch of speech gets a small nod. Interrupting mid-reply gets a quick blink.

In the local demo, try `what's the weather in Paris?`, `show slightly sad eyes`, `wink` or `roll your eyes`. The standalone motion preview accepts the same gesture calls under **Try an AI tool call**.

## Connect a model

### Free local option with Ollama

1. Install and open [Ollama](https://ollama.com/download). If no server is running, start `ollama serve` in a separate terminal. An existing tray instance already serves requests.
2. Pull a tool-capable model. This example downloads about 1.9 GB. [Qwen2.5 model and Ollama tool calling](https://ollama.com/library/qwen2.5) · [Streaming tool calls](https://ollama.com/blog/streaming-tool)

   ```sh
   ollama pull qwen2.5:3b
   ```

3. Open **Connections**. Choose **Ollama** and **Modular speech and text**. Leave the URL at `http://127.0.0.1:11434`. Use **Test and load models**, select `qwen2.5:3b`, and choose **Save connection**.
4. On **Talk**, say or type `Invent a new expression with a pink crescent left eye and a cyan spiral right eye. Save it as orbit.` Check **Eye Studio** for `orbit`. Small models can misunderstand tool calls. A larger tool-capable model may work better with the same prompt.

Ollama handles the AI locally. For a fully local voice setup, select **Vosk offline** and **System voice** with an installed local voice.

### OpenAI or Gemini realtime audio

1. Create an API key for your project in [OpenAI Platform](https://platform.openai.com/api-keys) or [Google AI Studio](https://aistudio.google.com/api-keys). Check usage and billing in the provider account.
2. In **Connections**, pick that provider and **Native realtime audio**. Paste the key. **Test and load models** saves the settings and lists the models the key can see. This checks the text model catalog. The realtime handshake runs when you open the mic.
3. In **Realtime model**, enter a session model supported by your account. For OpenAI, use `gpt-realtime-2.1` if listed or another model supported by the Realtime sessions endpoint. For Gemini, use the native-audio Live model from the [Gemini Live quickstart](https://aistudio.google.com/docs/live-api) that your key can access. The default voices are `marin` for OpenAI and `Kore` for Gemini. Pick a standard text model separately for text messages and camera analysis. [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime-conversations) · [Gemini WebSocket protocol](https://ai.google.dev/api/live)
4. Save, verify your devices, and try **Push to talk** in **Talk**. For a continuous native conversation, choose **Start realtime listening** in **Voice**. In that mode, microphone audio goes to the selected provider until you stop listening or mute. Try the same `orbit` instruction over voice.

### Gemini, OpenAI, Anthropic, and custom text endpoints

Choose **Modular speech and text**, paste the provider's key, select a text model that supports tool calls, and save. OpenAI offers **Responses** and **Chat Completions**. Anthropic uses Messages. For other OpenAI-compatible servers, choose **OpenAI-compatible endpoint** and enter the API base URL including any prefix such as `/v1`. If a provider omits the model catalog, enter the model ID manually and test by sending a message. [Claude streaming](https://platform.claude.com/docs/en/build-with-claude/streaming) · [Ollama chat endpoint](https://docs.ollama.com/api/chat)

## Add an offline wake phrase

1. Install Python 3.10 or 3.11 and install Vosk. Use the same Python executable in the Voice form. A virtual environment is also fine.

   ```sh
   python -m pip install vosk
   ```

   On Windows, `py -3.11 -m pip install vosk` selects an installed Python 3.11. Find the executable with `py -3.11 -c "import sys; print(sys.executable)"`. On macOS or Linux, use `python3` in both the command and the settings if that is how Python is installed.

2. Download and extract [Vosk small US English](https://alphacephei.com/vosk/models). Pick `vosk-model-small-en-us-0.15` for the example. In **Voice**, paste the extracted model folder's absolute path in **Vosk model folder** and enter the Python executable. Set **Offline wake phrase** to `hello computer` and save.
3. Choose **Enable offline wake**. When the indicator confirms it is listening locally, say **hello computer**, pause briefly, then speak your command. Energy-based VAD finishes the recording after a pause for PCM-based recognition. Try common words from the model's vocabulary for custom phrases. Use **Vosk offline** as the recognition service if you also want the spoken command transcribed locally.

## Configure services and tools

- **Speech recognition** supports OpenAI Whisper, Groq Whisper, Deepgram, Vosk, and an OpenAI-compatible LAN faster-whisper server. For the LAN service, enter its base ending in `/v1`. OpenAI can reuse the key entered in Connections. The selected recognition service matters in Modular mode. Native Realtime handles its own input audio.
- **Speech output** supports the system voice, OpenAI, ElevenLabs, Gemini, Piper's JSON POST server, and an OpenAI-compatible Kokoro server. Enter the ElevenLabs voice ID, or a Gemini TTS model and voice. For Piper, enter the root of its HTTP synthesis server. For Kokoro, use its `/v1` base. Modular speech starts when the first sentence or clause is available. In **Activity**, compare **First text** and **First speech queued**. Actual playback latency depends on the selected service.
- **Timers and memory** are stored in SQLite. Ask `set a timer for 15 seconds`, `remind me to stretch in 30 seconds`, or `remember my coffee order is a flat white`. Edit saved items under **Activity**. Keep the app tab open to hear scheduled alerts. **Voice → Custom alarm sound** saves an audio file up to 2 MB. Use **Use the default alarm tone** to clear it.
- **Google Search** uses the Gemini key saved in Connections, even when another provider runs the conversation. In **Activity → Integrations**, the **Web search provider** picker lets you change engines. **Automatic** selects Google Search when a Gemini key is available and otherwise uses DuckDuckGo Instant Answers. Choose **Google Search · Gemini** to select it explicitly. `search.model` sets the separate grounding model. Try **Search Google for the latest NASA Artemis mission update** in Talk. The globe stays on screen while the search runs, and Google sources appear with the result. In native realtime voice, the agent points to the answer in Talk. Google Search availability depends on the Gemini project’s Search Grounding quota. Weather uses Open-Meteo.
- **Home Assistant** uses `home.url`, `home.key`, `home.transport` (`rest` or `websocket`), and a list of enabled services in `home.allowed`, for example `["light.turn_on", "light.turn_off"]`. Name the entity ID in your request. [Home Assistant developer API](https://developers.home-assistant.io/docs/api/rest/)
- **Webhooks** are configured by alias. Set `webhooks` to a list, for example `[{"id":"desk_lamp","kind":"http","url":"http://192.168.1.50:9000/lamp","method":"POST"}]`. The agent supplies a message. The endpoint receives `{ "message": "…" }`. MQTT uses `kind: "mqtt"`, a broker `url`, and a fixed `topic`. To enable it, run `npm install --no-save --package-lock=false mqtt` inside the simulator folder.
- **Camera** opens a single-frame permission prompt when a connected model uses the vision tool. Approve with **Allow once**. The frame goes to the selected vision-capable text model after capture. The camera control in Quick settings can block requests altogether.

Keys and device data are local to the PC. Service keys are stored in the local SQLite database, which is not encrypted by the simulator. The terminal prints its data folder at startup. The default is `.jaxels-pc` under your user folder. Set `JAXELS_DATA_DIR` to choose a different directory. The API returns saved-key indicators rather than the key values.
