# CodeCast

A self-contained browser page for moving source code from one computer to another through the air: one laptop plays it as sound, the other laptop listens with its microphone and rebuilds the exact text.

Open the live site at **https://mega-holdings.github.io/dictator/** in a current Chrome or Edge browser. No installation, account, server or API key is needed. Everything runs inside the page; no sound or code leaves either computer.

## Quick start (sound signal, recommended)

1. **Receiving laptop:** open the site, click **Receive**, press **Start listening** and click **Allow** when the browser asks for the microphone. After the first time, opening `https://mega-holdings.github.io/dictator/#receive` starts listening by itself.
2. **Sending laptop:** paste the code (or open a file), turn the volume up, and press **Test beep**. The receiving page shows "Hearing a CodeCast tone" when the beep gets through.
3. Press **Send as sound**. The receiving page fills in its pieces and shows the code with **✓ VERIFIED** once every piece is in. It then stops listening by itself.

The speed is set to **Turbo** (new in v3): put the laptops close together, ideally within about half a metre. If Turbo does not get through, choose **Fast**, **Normal** or **Safe**, which are slower but cope with more distance, noise and echo.

Leave **Keep repeating** ticked if the room is noisy: the receiver keeps the pieces it already has and only needs the missing ones on the next round.

## The three ways to send

| Way | How it works | Speed for ~1,500 characters |
|---|---|---|
| Sound signal, Turbo (v3, laptops close together) | 2000 pitches at once in long chords, 2 bits per pitch; every second round is a sturdier 1-bit backup | About 3.4 s (backup round 5.5 s) |
| Sound signal, Fast / Normal / Safe (v2) | Short beeps at 48 pitches, each piece protected by Reed-Solomon error correction and a checksum | Fast about 2 min, Normal about 3 min, Safe about 4½ min |
| Spoken words + page listener (new) | The sender speaks code words; the receiving page's own speech recognition types and checks them | About 12 min |
| Spoken words + Windows voice typing (v1) | Same words, typed by Windows voice typing (Win+H) into the transcript box | About 12 min |

All three end with the same SHA-256 check over the whole code, so a misheard part is rejected rather than silently changing the code.

## How Turbo works

Instead of one beep at a time, Turbo plays 2000 pitches together (1,500 to 6,500 Hz, 2.5 Hz apart) as one chord lasting about half a second. Each pitch carries its information in how far its wave has shifted since the previous chord, so the colouring of the speaker, microphone and room cancels out. Each chord begins with 0.125 s of settling time in which the room's echo of the previous chord dies down; only the last 0.4 s is listened to. A short rising sweep at the start and end of each burst lets the receiver measure how much the two laptops' sound-card clocks disagree and correct for it.

A burst carries 4 pieces of 191 bytes. Every piece has 48 bytes of Reed-Solomon repair data and a CRC-32 check, and the whole transfer still has to pass the SHA-256 check, exactly as in v2. With **Keep repeating** ticked, rounds alternate between the fastest version (2 bits per pitch) and a sturdier backup (1 bit per pitch); the receiver combines pieces from both.

Measured on the same simulated laptops (clean recording), Daniel's 988-character calculator script: Turbo 1.7 s, Fast 69 s, Normal 104 s, Safe 155 s. That is about 60 times faster than Normal and 40 times faster than Fast.

## Why the receiving laptop did not hear anything in v1

The v1 receiving page never switched the microphone on itself. It only had a text box and relied on Windows voice typing to type into it. If the box was not clicked, Win+H was not running, Windows had blocked or picked the wrong microphone, or voice typing timed out, nothing was typed and nothing could be decoded. v2's receiving page asks the browser for the microphone directly, shows a live sound meter and a microphone picker, and decodes by itself.

## What a web page can and cannot do

- **Can:** ask to use the microphone (you click Allow once per site), list microphones and pick one, play sound and, in Chrome and Edge, pick which speaker plays it.
- **Cannot:** change Windows volume, unmute the laptop, or change system sound settings. Browsers block this for every website. Turn the sending laptop's volume up yourself and make sure Windows lets the browser use the microphone (Settings > Privacy & security > Microphone).

## If nothing is heard

1. Both pages must be opened from the **https** address (not a saved file), otherwise browsers refuse the microphone.
2. Click the padlock next to the address and check that Microphone is set to Allow.
3. Pick the right microphone in the list on the Receive tab and watch the sound meter move when you speak.
4. Turn the sending laptop's volume up and press **Test beep**. Keep the laptops within about a metre at first.
5. Close apps that may hold the microphone (Teams, Zoom, voice typing).

## Testing

The sound modem was tested in simulated rooms (laptop speaker, echo, babble and white noise, microphone clock drift, 16–48 kHz microphones) and the whole page was tested end to end in a simulated browser with a fake speaker and microphone. `dev/tests/turbo_rooms.sh` checks Turbo in close-range rooms. See the pull requests for results.
