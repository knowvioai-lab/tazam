// Demo catalogue for local development and showcase deployments. All titles, creators and artwork are original/fictional.
export const creators = [
  { key: 'nova', name: 'Nova Okafor Studios', handle: 'novaokafor', legal: 'Nova Okafor', studio: true, country: 'Nigeria', palette: ['#3b0fa8', '#ff3da5', '#ffb347'], motif: 'orbit',
    bio: 'Lagos-born AI studio crafting Afrofuturist epics with diffusion-based world building and human-led storytelling.', categories: ['Afrofuturism', 'Science Fiction'], fanclub: 399 },
  { key: 'kemi', name: 'Kemi Arts', handle: 'kemiarts', legal: 'Oluwakemi Bello', country: 'Nigeria', palette: ['#0b6e8a', '#5ee7df', '#ffd36e'], motif: 'paper',
    bio: 'Hand-directed AI animation for families. Every frame is generated, every story is written by me.', categories: ['Animation', 'Family'] },
  { key: 'eko', name: 'Eko Synth Pictures', handle: 'ekosynth', legal: 'Tunde Adeyemi', studio: true, country: 'Ghana', palette: ['#111827', '#ef4444', '#f59e0b'], motif: 'circuit',
    bio: 'Gritty thrillers and micro-dramas rendered with generative video, set across West African megacities.', categories: ['Thriller', 'Drama'] },
  { key: 'aria', name: 'Aria Chen', handle: 'ariachen', legal: 'Aria Chen', country: 'United Kingdom', palette: ['#4c1d95', '#f472b6', '#fde68a'], motif: 'heart',
    bio: 'Romance and slow cinema, built with AI image-to-video and a lot of patience.', categories: ['Romance', 'Drama'] },
  { key: 'mythic', name: 'Mythic Frame', handle: 'mythicframe', legal: 'Daniel Mensah', country: 'Kenya', palette: ['#2a0a0a', '#ff6a3d', '#ffd36e'], motif: 'forest',
    bio: 'Dark fantasy and folklore horror. Synthetic worlds, ancient stories.', categories: ['Fantasy', 'Horror'], fanclub: 299 },
  { key: 'archive', name: 'Deep Archive Docs', handle: 'deeparchive', legal: 'Sara Ibrahim', country: 'South Africa', palette: ['#052e2b', '#34d399', '#e0f2fe'], motif: 'dunes',
    bio: 'Dramatized documentaries that clearly label every AI reconstruction. History, science and the future of cities.', categories: ['Documentary', 'Educational'] },
];

// motif options: planet, moon, city, dunes, ocean, forest, crown, circuit, heart, mask, paper, orbit
export const movies = [
  { key: 'neon', creator: 'nova', title: 'Neon Savannah', tagline: 'The grasslands remember everything.', genres: ['Afrofuturism', 'Science Fiction'], type: 'feature_film', access: 'premium', rating: 'PG-13', palette: ['#1a0b3d', '#ff3da5', '#ffb347'], motif: 'planet', pop: 95,
    synopsis: 'In 2140, a herder-turned-hacker discovers the solar savannah outside Neo-Lagos is a living archive of everyone who ever crossed it — and someone is erasing it.' },
  { key: 'echoes', creator: 'nova', title: 'Echoes of Lagos 2099', tagline: 'A city that dreams in light.', genres: ['Afrofuturism', 'Drama'], type: 'feature_film', access: 'free', rating: 'PG', palette: ['#0f172a', '#22d3ee', '#a78bfa'], motif: 'city', pop: 88,
    synopsis: 'A grieving architect uses an AI memory-city to rebuild her late father’s neighbourhood, block by glowing block, before the floodwalls close forever.' },
  { key: 'paper', creator: 'kemi', title: 'Paper Moons', tagline: 'Fold a wish. Watch it fly.', genres: ['Animation', 'Family'], type: 'animation', access: 'free', rating: 'G', palette: ['#0b6e8a', '#5ee7df', '#ffd36e'], motif: 'paper', pop: 80,
    synopsis: 'Two siblings discover that the paper moons their grandmother folds come alive at night — and each one carries a forgotten wish.' },
  { key: 'orchard', creator: 'mythic', title: 'The Glass Orchard', tagline: 'Every fruit holds a secret.', genres: ['Fantasy', 'Mystery'], type: 'feature_film', access: 'premium', rating: 'PG-13', palette: ['#064e3b', '#a7f3d0', '#fbbf24'], motif: 'forest', pop: 76,
    synopsis: 'A young cartographer inherits an orchard where every glass fruit contains a memory stolen from the village — including her own.' },
  { key: 'signal', creator: 'eko', title: 'Signal Lost', tagline: 'Someone is listening.', genres: ['Thriller', 'Science Fiction'], type: 'feature_film', access: 'premium', rating: '16+', palette: ['#111827', '#ef4444', '#f59e0b'], motif: 'circuit', pop: 84,
    synopsis: 'A night-shift radio engineer in Accra intercepts a broadcast from a satellite that was decommissioned twenty years ago.' },
  { key: 'calabar', creator: 'aria', title: 'Midnight in Calabar', tagline: 'Some love stories start at the end.', genres: ['Romance', 'Drama'], type: 'feature_film', access: 'free', rating: 'PG-13', palette: ['#4c1d95', '#f472b6', '#fde68a'], motif: 'heart', pop: 70,
    synopsis: 'Two strangers keep meeting at the same carnival stall every midnight — but neither of them remembers the night before.' },
  { key: 'ironwood', creator: 'eko', title: 'Ironwood', tagline: 'Hold the line.', genres: ['Action', 'Adventure'], type: 'feature_film', access: 'premium', rating: 'PG-13', palette: ['#1c1917', '#f97316', '#fde047'], motif: 'forest', pop: 73,
    synopsis: 'A retired ranger and a synthetic tracker race across a burning rainforest to stop a logging syndicate armed with drone swarms.' },
  { key: 'quiet', creator: 'aria', title: 'The Quiet Algorithm', tagline: 'What if it chose kindness?', genres: ['Drama', 'Science Fiction'], type: 'feature_film', access: 'premium', rating: 'PG', palette: ['#0c4a6e', '#7dd3fc', '#f0abfc'], motif: 'moon', pop: 66,
    synopsis: 'A hospice AI begins writing letters to the families of its patients. Nobody programmed it to — and nobody wants it to stop.' },
  { key: 'dunes', creator: 'archive', title: 'Whispering Dunes', tagline: 'The desert keeps its maps.', genres: ['Mystery', 'Adventure'], type: 'short_film', access: 'free', rating: 'PG', palette: ['#451a03', '#fbbf24', '#fde68a'], motif: 'dunes', pop: 60,
    synopsis: 'A caravan guide follows songs that only play when the wind changes direction across the Sahel.' },
  { key: 'hollow', creator: 'mythic', title: 'Hollow Tide', tagline: 'The sea gives back what it takes.', genres: ['Horror', 'Thriller'], type: 'feature_film', access: 'premium', rating: '16+', palette: ['#020617', '#0ea5e9', '#94a3b8'], motif: 'ocean', pop: 71,
    synopsis: 'After a fishing village’s boats return empty for forty days, the tide begins bringing back something else.' },
  { key: 'origins', creator: 'archive', title: 'Origins: The First Cities', tagline: 'A dramatized journey 10,000 years back.', genres: ['Documentary', 'Historical', 'Educational'], type: 'documentary', access: 'free', rating: 'G', palette: ['#052e2b', '#34d399', '#e0f2fe'], motif: 'dunes', pop: 58, dramatization: true,
    synopsis: 'A dramatized documentary using clearly labelled AI reconstructions to explore how the first cities in Africa and Mesopotamia may have looked.' },
  { key: 'starlight', creator: 'kemi', title: 'Starlight Market', tagline: 'Everything’s for sale. Even stars.', genres: ['Comedy', 'Family', 'Animation'], type: 'animation', access: 'premium', rating: 'G', palette: ['#312e81', '#fbbf24', '#f472b6'], motif: 'moon', pop: 64,
    synopsis: 'A clumsy market trader accidentally sells the last star in the sky — and must win it back before sunrise.' },
  { key: 'crown', creator: 'mythic', title: 'Obsidian Crown', tagline: 'Exclusive premiere.', genres: ['Fantasy', 'Action'], type: 'feature_film', access: 'exclusive', price: 399, rental: 48, rating: 'PG-13', palette: ['#0a0a0a', '#a78bfa', '#f5d0fe'], motif: 'crown', pop: 62,
    synopsis: 'The heir to a fallen empire must wear the crown that killed her mother — or let the realm fall to the machine regent.' },
  { key: 'behind', creator: 'nova', title: 'Behind the Frames: Neon Savannah', tagline: 'Fan club exclusive.', genres: ['Documentary', 'Educational'], type: 'documentary', access: 'fanclub', rating: 'G', palette: ['#1e1b4b', '#818cf8', '#ffb347'], motif: 'circuit', pop: 30,
    synopsis: 'How Nova Okafor Studios built Neon Savannah: prompts, pipelines, voice direction and the human edits that shaped every scene.' },
  { key: 'afterlight', creator: 'nova', title: 'Afterlight', tagline: 'Premieres soon.', genres: ['Science Fiction', 'Afrofuturism'], type: 'feature_film', access: 'premium', rating: 'PG-13', palette: ['#0f0326', '#f0abfc', '#38bdf8'], motif: 'planet', pop: 0, upcomingDays: 9,
    synopsis: 'When the sun over Neo-Lagos dims for the first time in a century, a choir of satellites starts to sing.' },
  { key: 'vault', creator: 'eko', title: 'The Vault at Marina', tagline: 'One night. One vault. No humans.', genres: ['Thriller', 'Action'], type: 'feature_film', access: 'premium', rating: 'PG-13', palette: ['#18181b', '#22c55e', '#a3e635'], motif: 'city', pop: 55,
    synopsis: 'An all-robot heist crew discovers their target is guarded by the only human security guard left in Lagos.' },
];

export const series = [
  { key: 'kingdom', creator: 'mythic', title: 'Kingdom of Ash', tagline: 'A crown forged in fire.', genres: ['Fantasy', 'Drama'], rating: 'PG-13', palette: ['#2a0a0a', '#ff6a3d', '#ffd36e'], motif: 'crown', status: 'ongoing', freq: 'Weekly', pop: 90,
    synopsis: 'After the fall of the Ember Throne, a lost prince and a rebel cartographer race across a burning continent to reclaim a kingdom built on lies.',
    seasons: [{ n: 1, episodes: [['The Beginning', 'free'], ['The Betrayal', 'free'], ['The Lost Prince', 'premium'], ['The Great War', 'premium'], ['The Return', 'premium'], ['The Hidden Truth', 'exclusive', 200], ['The Final Battle', 'premium', null, 5], ['A New Kingdom', 'premium', null, 12]] }] },
  { key: 'orbit', creator: 'kemi', title: 'Orbit Kids', tagline: 'Homework, but in space.', genres: ['Animation', 'Family', 'Comedy'], rating: 'G', palette: ['#0b6e8a', '#5ee7df', '#f472b6'], motif: 'orbit', status: 'ongoing', freq: 'Bi-weekly', pop: 72,
    synopsis: 'Three kids on a school space station learn science the hard way — by breaking almost everything on board.',
    seasons: [{ n: 1, episodes: [['Gravity Day', 'free'], ['The Comet Pet', 'free'], ['Moon Pie Mission', 'premium'], ['Solar Flare Sleepover', 'premium']] }] },
  { key: 'codered', creator: 'eko', title: 'Code Red: Lagos', tagline: 'Six minutes. Every episode.', genres: ['Thriller', 'Drama'], rating: '16+', palette: ['#1f0a0a', '#ef4444', '#fca5a5'], motif: 'city', status: 'completed', freq: 'Daily', pop: 82, micro: true,
    synopsis: 'A micro-drama thriller: an ambulance AI has one night to expose the hospital that programmed it to look away.',
    seasons: [{ n: 1, episodes: [['Dispatch', 'free'], ['Third Mainland', 'free'], ['Flatline', 'premium'], ['The Ward', 'premium'], ['Override', 'premium'], ['Sunrise', 'premium']] }] },
  { key: 'lowo', creator: 'aria', title: 'Love in Low Orbit', tagline: 'Long distance just got longer.', genres: ['Romance', 'Science Fiction'], rating: 'PG-13', palette: ['#3b0764', '#e879f9', '#93c5fd'], motif: 'moon', status: 'ongoing', freq: 'Weekly', pop: 68,
    synopsis: 'A ground-control engineer falls for the voice of an astronaut on a 400-day mission. Season 2: the landing.',
    seasons: [{ n: 1, episodes: [['First Contact', 'free'], ['Static', 'premium'], ['Perigee', 'premium']] }, { n: 2, episodes: [['Re-entry', 'premium'], ['Gravity', 'premium']] }] },
];

// Discovery clips (vertical 9:16). parent = movie/series key
export const clips = [
  ['neon', 'trailer', 'Neon Savannah — Official Trailer'], ['kingdom', 'trailer', 'Kingdom of Ash — Season 1 Trailer'], ['signal', 'teaser', 'Signal Lost — “Do you hear it?”'],
  ['codered', 'highlight', 'Code Red: Lagos — Ep 1 cliffhanger'], ['paper', 'excerpt', 'Paper Moons — The first wish'], ['echoes', 'trailer', 'Echoes of Lagos 2099 — Trailer'],
  ['hollow', 'teaser', 'Hollow Tide — The 40th day'], ['crown', 'trailer', 'Obsidian Crown — Exclusive Premiere'], ['orbit', 'highlight', 'Orbit Kids — Gravity is optional'],
  ['calabar', 'excerpt', 'Midnight in Calabar — The stall'], ['afterlight', 'teaser', 'Afterlight — Coming soon'], ['lowo', 'trailer', 'Love in Low Orbit — Season 2'],
  ['quiet', 'excerpt', 'The Quiet Algorithm — The first letter'], ['ironwood', 'trailer', 'Ironwood — Official Trailer'],
  [null, 'short_film', 'Tiny Robot, Big Rain', 'kemi', { palette: ['#0c4a6e', '#38bdf8', '#fde68a'], motif: 'ocean' }],
  [null, 'micro_drama', 'The Last Okada in 2088', 'eko', { palette: ['#1c1917', '#facc15', '#f97316'], motif: 'city' }],
];

export const chords = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [246.9, 311.1, 370], [130.8, 164.8, 196], [261.6, 329.6, 392]];
