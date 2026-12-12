# Bharat Rail 3D — recorded sound credits and licences

All recordings come from Wikimedia Commons. They were trimmed, filtered, looped and encoded to MP3 (mono, 44.1 kHz) by `tools/make-sound-pack.py`. The game code is not affected by these licences. Each **audio file** keeps the licence of its source recording. Derivatives of CC BY-SA works are released under the same CC BY-SA licence.

| Game file | Source recording | Author | Licence | What was done |
|---|---|---|---|---|
| `horn_wap7.mp3, horn_wap7_loop.mp3, train_pass.mp3` | [Rajdhani Express arriving in Prayagraj Junction station.webm](https://commons.wikimedia.org/wiki/File:Rajdhani_Express_arriving_in_Prayagraj_Junction_station.webm) | Psubhashish | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | Horn: 11.56–13.52 s, high-passed at 240 Hz to remove the train rumble; sustain loop made from 11.95–13.05 s with a crossfade. Passing rumble: 4.6–11.45 s, made into a loop. |
| `roll_onboard.mp3` | [An Indian train viwed from another train.webm](https://commons.wikimedia.org/wiki/File:An_Indian_train_viwed_from_another_train.webm) | Dr Umesh Prasad | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 0.25–7.05 s, rumble below 35 Hz removed, crossfaded into a seamless loop, loudness normalised. |
| `loco_wap4_run.mp3` | [WAP4 with train at kochuveli.webm](https://commons.wikimedia.org/wiki/File:WAP4_with_train_at_kochuveli.webm) | 4-RAZOR 01 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) | Steady section 12.6–24.8 s (after the horn), crossfaded into a loop, loudness normalised. |
| `station_platform.mp3` | [WAP-7 & WAG-5 pulling an Indian freight train at DDJ.webm](https://commons.wikimedia.org/wiki/File:WAP-7_%26_WAG-5_pulling_an_Indian_freight_train_at_DDJ.webm) | Projjalm | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 8.1–19.0 s (after the horn), high-passed at 120 Hz, crossfaded into a loop. |
| `rail_joints.mp3` | [Rail Joint sound OER HiSE.ogg](https://commons.wikimedia.org/wiki/File:Rail_Joint_sound_OER_HiSE.ogg) | Cassiopeia sweet | Public domain | Three single joint impacts cut out (≈0.23 s each) and assembled into a sprite. |
| `rail_joints.mp3` | [Rail Joint sound OER MSE.ogg](https://commons.wikimedia.org/wiki/File:Rail_Joint_sound_OER_MSE.ogg) | Cassiopeia sweet | Public domain | Three single joint impacts cut out (≈0.23 s each) and assembled into a sprite. |

Licence summaries:
- **CC BY-SA 4.0**: https://creativecommons.org/licenses/by-sa/4.0/. Credit the author and share the derived audio files under the same licence.
- **CC BY 4.0**: https://creativecommons.org/licenses/by/4.0/. Credit the author.
- **CC0 / Public domain**: no conditions. Credit is given anyway.

The rail-joint recordings are of Japanese EMUs (Odakyu). A wheel hitting a rail joint sounds essentially the same on Indian broad gauge, and the playback rate follows train speed in game.
If a sample fails to load, the game falls back to its built-in synthesised sounds.
