# How jaxels was made to answer faster

Every measure taken so far to make jaxels answer sooner, what it changed, and how long things took without it.

**How the times were measured.** "Spot" times are on the Echo Spot itself: a typed question sent to jaxels on the Spot,
timed to the moment the first spoken sentence is ready to play (nothing was played aloud). Spoken questions add the
hearing time (see Hearing below) and about 1 s of silence before jaxels decides you have finished. "Home model" times
are from the PC to the home server's Ollama, to the first words and to the end of the answer. Every number here was
measured; where something was not, it says so and gives no number.

The home server is a Proxmox container ("spot") on a CPU (no GPU): Ollama for thinking, Speaches for hearing (Whisper)
and the Piper voice, Kokoro for another voice and, from 0.1.13, SearXNG for web search.

## At a glance

| Question (Spot, Local) | Before | Now |
|---|---|---|
| "What is eBay?" | 47.6 s, then a paragraph (home model) | 2.7 s, one or two sentences |
| "What is a black hole?" | about 70 s (searched the web first) | 3.0 s |
| A fun fact (the moon) | 16 s | under 3 s |
| "Set a 20 second timer" | about 2 s to set, then a second request and a long reply; the timer was nearly over by the end | 0.3 s, "Timer set for 20 seconds." |
| "What time is it?" | about 2 s, with a wrong time zone | 0.15 s |
| "Who won the NorCal CCS football championship?" (a web search) | about 10 s to "let me look that up", 20 s more, then no answer (as you timed it) | "Let me look that up" at 2.3 s, the answer at 8.2 s |
| The first answer after jaxels is updated or restarted | not measured | 12.7 s |
| Any answer, home server (0.1.8 and before) | about a minute | 0.8 to 3 s |
| Any answer on Auto (Gemini thinks) | 3 to 11 s | 1.1 to 1.6 s |

## Thinking (the model)

1. **A faster home model: `granite4:tiny-h` instead of `qwen3:8b`** (0.1.10). Granite is a mixture of experts: it uses
   about 1B of its 7B weights per word, so a CPU writes it much faster.
   - First words: about 3.5 s → 0.6 to 2.7 s (home model).
   - A timer request: 15 s → 2.4 s (home model).
   - First answer after loading: 68 s → 49 s.
   - Cost: it is a smaller model (it slips on sums sometimes, and needed the fixes in 6 and 11).

2. **The instructions stay the same from turn to turn** (0.1.10). A model on a CPU re-reads its whole prompt from the
   first thing that changed. jaxels' instructions and tool list are about 2,000 words, and the time used to sit inside
   them, so every turn re-read all of it. The time now comes as a short note just before each question, and earlier
   turns are sent back unchanged, so only the new part is read.
   - Every home answer: about a minute → seconds (the 0.6 to 2.7 s above).
   - Still: after jaxels is updated or restarted (its instructions change), the first answer waits while the model
     reads them once (see 22); after the model was unloaded, it also waits for the model to load (see 23).

3. **The model stays loaded for 24 hours** (`OLLAMA_KEEP_ALIVE: 24h` in the home server's setup). Without it, Ollama
   unloads the model after 5 quiet minutes and the next answer first waits 34.9 s while it loads again.

4. **Answer from knowledge, search only for things that change** (0.1.11). Both brains searched the web for general
   knowledge ("the capital of France", the moon). The instructions now say what needs a search (news, prices, scores,
   schedules...) and what never does.
   - A fun fact on Local: 16 s → under 3 s. Searches for general knowledge added 5 to 12 s each.

5. **A "no search needed" note with each question for the home model** (0.1.11). Granite ignores rules in its
   instructions but heeds a note that comes with the question. Questions with no sign of needing current information
   get it.

6. **Needless searches are turned down without running** (0.1.13). Granite still searched for "what is eBay". Now,
   when a question shows no sign of needing current information and the model asks for a search anyway, jaxels
   answers the request at once with "no search needed", and the model answers from its own knowledge about a second
   later. Nothing is said while it waits. A clear ask for something current (news, latest, prices, scores, "look it
   up") gets the opposite note, telling it to search.
   - "What is eBay?": 47.6 s → 2.0 s (home model), 2.7 s to the first spoken sentence on the Spot.
   - "What is a black hole?": about 70 s → 2.8 s (home model).
   - A search also left its long results in the conversation, which made the next answer slower too.

7. **Short answers** (0.1.13). Answers are asked to be one or two short sentences unless you ask for more (detail, a
   list, steps, a story). For the home model this also comes with each question.
   - "How do airplanes fly?": 7.0 s to the end of the answer → 2.3 s (home model).
   - Hearing the answer out loud also takes less time; how much was not measured (nothing is played during tests).

8. **Markdown taken out of home answers** (0.1.10). Not a speed change: it stops "asterisk asterisk" being read out.

## Doing things without the model

9. **Quick commands** (0.1.12). A clear request is carried out by jaxels itself the moment your words are known, with
   no model at all: setting a timer (with a name, "half an hour", "a minute and a half"...), cancelling timers, alarms
   or reminders, listing them, how long is left on a timer, the time and the date. The reply is short ("Timer set
   for 20 seconds.", with a nod). When Gemini is already answering from the recording, that answer is dropped.
   - "Set a timer": about 2 s for the model to call the tool, then a second request to say so, then a long reply →
     0.29 s to the spoken reply on the Spot (under 10 ms to set it).
   - "What time is it?": 0.15 s; "What timers do I have?": 0.12 s; "Cancel all timers": 0.11 s.

10. **No second request after an alarm, reminder or timer the model sets** (0.1.12). jaxels says "Alarm set for 7:00
    AM tomorrow." itself instead of asking the model again.
    - Saves one request: about 1 s on the home model (an alarm now takes 2.5 to 3 s in all).

11. **Fixes that came with these** (0.1.12): an alarm's date now wins over a wrong number of seconds that granite
    sometimes adds (an alarm for 6:30 PM was set for 9:21 PM), and the timer list the model gets holds only what is
    still waiting. Correctness, not speed.

12. **The time in another place from a tool** (0.1.12): `world_time` answers at once and correctly; the model used to
    work it out (Tokyo came out two hours off).

## Hearing

13. **Gemini answers from the recording while it is written down** (0.1.6). The answer used to wait for the
    transcript. Now both start from the recording at the same time.
    - Saves the time the transcript takes on every spoken question on Auto (about 3 s when it was measured in 0.1.6).

14. **A faster home hearing model: `faster-whisper-base.en`** (0.1.11) instead of `distil-small.en`.
    - A short request: 2.2 s → 1.1 s. (`tiny.en` takes 0.7 s but hears worse.)

## Speaking

15. **Piper is the home voice** (0.1.11) instead of Kokoro.
    - About 3 s per sentence (even four words) → 0.3 to 0.5 s.
    - Kokoro voice names still work for whoever prefers its sound.

16. **On Auto, the home server always speaks** (0.1.11). Gemini's voice takes seconds per sentence, is metered, and its
    free quota ran out: every answer first waited for a failed Gemini voice request, then Kokoro.
    - Auto, first spoken sentence: 3 to 11 s → 1.1 to 1.6 s (together with 4, 14 and 15).

17. **The first sentence is spoken as soon as it is written** (0.1.5). The rest of an answer follows sentence by
    sentence (for Gemini's voice, in batches, to save quota). You hear the start of an answer while the model is still
    writing the end.

18. **A short "one sec" before slow work** (searches, weather, Home Assistant). Not faster, but you hear something
    within about 2 s instead of silence.

## Web search and weather

19. **Search on the home server (SearXNG)** (0.1.13, needs `add-search.sh` run once on the Proxmox host). On Auto and
    Local, jaxels searches there instead of through Gemini's Google Search. It needs no key and has no quota, and the
    model sums up the top results in a sentence or two.
    - A search itself: about 10 s through Gemini → 0.38 to 0.44 s on the home server (SearXNG asked directly, 20
      results each).
    - A whole question that needs a search, on the Spot: "Let me look that up" at 2.3 s, the answer at 8.2 s.
    - Gemini's search quota is used up as of 5 December 2026: searches through it currently fail with a rate limit
      error, so this also makes search work again.
    - If the home server's search fails, jaxels uses Gemini's for 5 minutes (30 when it is not set up) without trying
      the home server first, so a missing search does not slow anything down.

20. **A Google Search answer is read out only in part** (0.1.13). Its first two sentences are spoken; all of it is
    shown. Gemini is also asked for one or two sentences.

21. **Weather is remembered** (0.1.13). Where a city is gets looked up once, and a forecast is reused for 10 minutes.
    - Asking again skips one or both trips to Open-Meteo (how much time that saves was not measured).

## The home server itself

22. **Shorter instructions for the home model** (0.1.13). The home model now gets only what it uses: no face-animation
    tools (it rarely used them well), short rules for its face cues, and a short search rule.
    - Instructions and tools: 2,451 → 1,214 tokens (home model).
    - Reading them once, after jaxels is updated or restarted: 9.9 s (home model), 12.7 s to the first spoken
      sentence on the Spot. How long the old ones took to read was not measured.
    - A question after that: "What is eBay?" 3.0 s to the first spoken sentence on the Spot.

23. **The home server can no longer run out of memory** (`fix-memory.sh`, December 2026). On 5 December it did: the
    jaxels container was allowed 12 GB of a 16 GB machine that also runs another container, and the host swapped to its hard disk
    until nothing answered. Ollama now keeps one model in memory at a time (it used to allow three), Kokoro is stopped
    (it took 1.7 GB), and the container is limited and gets first call on the CPU.
    - The jaxels container: 5,647 MB in use → 4,613 MB; free memory on the host: 6.1 GB → 7.1 GB.
    - The model takes 4.5 GB in memory; loading it from the hard disk takes 34.9 s. It stays loaded for 24 hours (3).

## What still takes time

- **About 1 s of silence** before jaxels decides you have finished speaking (shorter would cut people off mid-breath).
- **Hearing on the home server**: about 1.1 s for a short request.
- **The first answer after an update or restart**: 12.7 s on the Spot, while the home model reads its instructions once.
- **The first answer after the model was unloaded**: 34.9 s more to load it from the hard disk (the home server keeps
  it loaded for 24 hours, and loads it again after a restart only when asked).
- **Long first sentences**: the first sentence is spoken only once the model has finished writing it, so a long one
  starts later (2.7 s for "eBay is an online marketplace where..." against 0.8 s for the first words).
