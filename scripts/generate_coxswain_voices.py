#!/usr/bin/env python3
"""
Scull3D Neural Coxswain Voice Pack Generator

Generates two studio-quality, emotive British rowing voice packs using Microsoft Neural TTS:
  - sonia (en-GB-SoniaNeural): Energetic, passionate Henley female coxswain
  - ryan  (en-GB-RyanNeural):  Warm, commanding British male sculling coach

Each line uses tone-tuned prosody (rate, pitch, volume) so race pushes sound genuinely urgent
and fired-up, recovery/rest cues sound calm and composed, and overtakes/victories sound thrilled.
"""

import asyncio
import json
import os
from pathlib import Path
import edge_tts

OUT_ROOT = Path(__file__).resolve().parent.parent / "public" / "audio" / "coxswain"

VOICES = {
    "sonia": "en-GB-SoniaNeural",
    "ryan": "en-GB-RyanNeural",
}

# Tone-matched expressive prosody profiles (rate, pitch, volume)
PROSODY = {
    "neutral":   {"rate": "+3%",  "pitch": "+1Hz", "volume": "+0%"},
    "encourage": {"rate": "+5%",  "pitch": "+3Hz", "volume": "+4%"},
    "training":  {"rate": "+4%",  "pitch": "+2Hz", "volume": "+2%"},
    "calm":      {"rate": "-4%",  "pitch": "-2Hz", "volume": "-2%"},
    "push":      {"rate": "+12%", "pitch": "+7Hz", "volume": "+10%"},
    "lead":      {"rate": "+10%", "pitch": "+6Hz", "volume": "+8%"},
    "victory":   {"rate": "+9%",  "pitch": "+8Hz", "volume": "+10%"},
}

# Complete catalog of emotive sculling callouts (id, tone, spoken text)
CLIPS = [
    # Preview sample for Setup screen
    ("preview", "push",
     "Come on! Sit tall, hands light on the handle — big legs on the drive! Let's go make this your best row yet!"),

    # Startup Countdown & Starts
    ("cd_30", "encourage",
     "Thirty seconds to the start! Get yourself strapped in, roll the shoulders loose, deep breath — let's have a brilliant row!"),
    ("cd_10", "neutral",
     "Ten seconds! Feet locked in, hands on the handle — eyes down the course!"),
    ("cd_5", "push",
     "Five seconds! Sit ready at the catch — attention!"),
    ("go_race", "push",
     "Go! Drive! Drive! Ten explosive strokes off the stake boat — get that hull flying!"),
    ("go_ghost", "push",
     "Go! Your Ghost is right alongside you in lane three — let's go chase yourself down!"),
    ("go_free", "encourage",
     "And away we go! Lovely calm water ahead — settle into a long, silky sculling rhythm!"),
    ("go_train", "training",
     "Alright, let's get to work! Lock onto your target split, breathe easy, and find that sweet rhythm!"),

    # Rival Catching Up / Tight Battle (high-emotion urgent push)
    ("catch_1", "push",
     "Come on! They're closing right on your stern — don't give them an inch! Big legs, power ten right now!"),
    ("catch_2", "push",
     "Rival surging in the next lane! Answer them! Crisp catch, smash those legs down!"),
    ("catch_3", "push",
     "Neck and neck! You've got more in the tank than they do — hold your length and press through!"),
    ("catch_4", "push",
     "Hold them off! Keep that handle drawing flat and make them fight for every single metre!"),
    ("catch_5", "push",
     "They're trying to move on you — not today! Sharp blades in, drive hard through the heels!"),
    ("catch_6", "push",
     "Right beside you! Stay fierce, stay tall, and push away on these next five strokes!"),

    # Falling Behind / Resolute Motivation
    ("behind_1", "encourage",
     "Hey, stay composed — don't rush the slide! Deep catch, heavy drive, we're reeling them right back in!"),
    ("behind_2", "encourage",
     "Breathe cleanly on the recovery! You've got plenty of strength left — long, heavy strokes, come on!"),
    ("behind_3", "encourage",
     "Walk it back stroke by stroke! Hang off the handle, trust your legs — you've got this!"),
    ("behind_4", "encourage",
     "Keep your head up! Tall through the back, lock into your rhythm, and start eating into that gap!"),
    ("behind_5", "encourage",
     "Dig deep now! Every single stroke counts — smooth hands away, then explode off the footplate!"),
    ("behind_6", "encourage",
     "Relax the shoulders on the recovery — then unleash everything you've got through the middle!"),

    # Overtaking / Taking the Lead (thrilled & triumphant)
    ("lead_1", "lead",
     "Yes! Moving right through them! Bow ball in front — keep that pressure pouring on!"),
    ("lead_2", "lead",
     "Brilliant surge! You've got clean water now — stay long, stay loose, and own this race!"),
    ("lead_3", "lead",
     "Look at that boat speed! Keep those puddles spinning behind the stern — you're flying!"),
    ("lead_4", "lead",
     "You're pulling away! What a move — hold this rhythm and don't look back!"),
    ("lead_5", "lead",
     "Outstanding! Clear water ahead — breathe, stay tall, and make every stroke a beauty!"),

    # Race Distance Milestones
    ("mile_1000", "encourage",
     "Halfway! One thousand metres gone, one thousand to go — settle in and wind up the pressure!"),
    ("mile_500_lead", "push",
     "Final five hundred metres! You're in front — lift the rate and bring this victory home!"),
    ("mile_500_chase", "push",
     "Final five hundred metres! They're right in front of you — wind it up and hunt them down!"),
    ("mile_250", "push",
     "Final two hundred and fifty metres! Rate up, legs down, empty the tank all the way to the finish line!"),

    # Structured Training Interval Transitions
    ("train_warmup", "calm",
     "Nice and easy on the warm-up — loose grip, clean catch, let the legs wake up smoothly."),
    ("train_work_1", "training",
     "Next interval — on we go! Lock onto that target split and hold a crisp, steady rhythm!"),
    ("train_work_2", "training",
     "Work block! Sit tall, drive with the legs, and keep your power right on the target!"),
    ("train_work_3", "encourage",
     "Strong work block now! Feel the connection on the catch and hold your pace steady!"),
    ("train_sprint_1", "push",
     "Sprint block! Lift the stroke rate right now — fast hands, explosive legs, let's fly!"),
    ("train_sprint_2", "push",
     "Time to push! High rate, full power — leave nothing behind on this interval!"),
    ("train_rest", "calm",
     "Easy paddle now! Shake out the arms, deep breaths in through the nose, recover cleanly."),
    ("train_cooldown", "calm",
     "Cool-down paddle — brilliant work today! Long, light strokes and let that heart rate come down."),

    # Finish Line Celebrations
    ("finish_win", "victory",
     "Boom! Across the line in first place! What an absolutely magnificent row — take a bow!"),
    ("finish_race", "lead",
     "Across the line! Brilliant grit and heart all the way down the course — paddle it out and catch your breath!"),
    ("finish_train", "victory",
     "Programme complete! Outstanding effort today — paddle light, stretch it out, you smashed it!"),
]


async def synth_one(sem: asyncio.Semaphore, pack: str, voice: str, clip_id: str, tone: str, text: str) -> None:
    async with sem:
        p = PROSODY[tone]
        out_dir = OUT_ROOT / pack
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"{clip_id}.mp3"
        comm = edge_tts.Communicate(
            text=text,
            voice=voice,
            rate=p["rate"],
            pitch=p["pitch"],
            volume=p["volume"],
        )
        await comm.save(str(out_path))


async def main() -> None:
    sem = asyncio.Semaphore(6)
    tasks = []
    for pack, voice in VOICES.items():
        for clip_id, tone, text in CLIPS:
            tasks.append(synth_one(sem, pack, voice, clip_id, tone, text))

    print(f"Synthesizing {len(tasks)} emotive neural voice clips across {list(VOICES.keys())}...")
    await asyncio.gather(*tasks)

    # Verify total size
    total_bytes = 0
    for pack in VOICES:
        pack_dir = OUT_ROOT / pack
        pack_bytes = sum(f.stat().st_size for f in pack_dir.glob("*.mp3"))
        total_bytes += pack_bytes
        print(f"  {pack}: {len(list(pack_dir.glob('*.mp3')))} clips, {pack_bytes / 1024:.1f} KB")
    print(f"Total voice pack size: {total_bytes / (1024 * 1024):.2f} MB")


if __name__ == "__main__":
    asyncio.run(main())
