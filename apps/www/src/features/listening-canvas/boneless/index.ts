import type { CanvasDefinition } from '../contracts'
import { tracks } from './tracks'

export const boneless: CanvasDefinition = {
  name: 'boneless',
  title: ['Boneless', 'hip hop'],
  lead: "I'm putting together some boneless beats and raps I've enjoyed over the years.",
  origin: {
    cover: 'origin',
    alt: 'As Above So Below cover',
    body: [
      'This album is what spawned the thought: ',
      {
        text: 'As Above So Below',
        href: 'https://fuzzoscope.bandcamp.com/album/as-above-so-below',
      },
      ', Ankhlejohn and Navy Blue.',
    ],
  },
  intro: [
    'Take the drum kit out of a rap record and your head can keep moving. This is a walk through music that does that, starting with drums so you can hear them go.',
    'Every track is split into drums, bass, voice and sample while it plays. Tap a part to take it out. Drag across a waveform to loop that bit.',
  ],
  sections: [
    {
      x: 1150,
      width: 580,
      title: 'All the bones',
      body: [
        "Kick, snare and hats tell you where you are. In this clip they're 70% of what you hear. Take the drums out. The loop was there the whole time, but now nothing tells you when to nod.",
      ],
    },
    {
      x: 1900,
      width: 620,
      title: 'Fewer bones',
      body: [
        "The drums are still here, but they're down to about a quarter of the sound. In all three, the voice is now the loudest part.",
      ],
    },
    {
      x: 2700,
      width: 620,
      title: 'Loose bones',
      body: [
        'Drums are around a tenth of the sound. Solo them. Are they keeping time, or just adding colour?',
      ],
    },
    { x: 3500, title: 'Interlude', body: [] },
    {
      x: 4050,
      width: 880,
      title: 'The loop holds it',
      body: [
        "No kit to speak of. Bass and sample make up more than half of every track here, so you find the bar when the loop comes back around. That's one way to be boneless.",
      ],
    },
    {
      x: 5200,
      width: 880,
      title: 'The voice holds it',
      body: [
        'The other way. The rapper is the loudest thing, more so as you go: from 48% up to 73%. Take the voice out. Can you still find the beat?',
      ],
    },
    {
      x: 6350,
      width: 800,
      title: 'So what makes it boneless?',
      body: [
        "It isn't only missing drums. A kit gives you a hit you can predict, over and over. Take it away and you have to find the time yourself, in a loop, a bassline or somebody's breathing.",
        "Pull the drums out of Mass Appeal and its steady pulse falls to about the level of the drumless tracks here. The bones were the drums. What you're nodding to now is everything they were holding up.",
        "While curating this, it started to feel like a love letter to Griselda, but lol - I'm gonna try and go a little farther and wider than that. May need a couple of posts to cover all the stuff? idk.",
        [
          {
            text: 'Boneless on Spotify',
            href: 'https://open.spotify.com/playlist/2cV7EcCjRIKPibAMIGFjUj',
          },
        ],
      ],
    },
  ],
  tracks,
}
