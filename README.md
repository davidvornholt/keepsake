# keepsake

> Built on [davidvornholt/standards](https://github.com/davidvornholt/standards).

`keepsake` is a command-line tool that turns a folder of photos into a small album of beautiful ones. It is made for photographers who enjoy taking photos and not the evenings of sorting and editing that follow, and for the AI agents that run it for them.

1. It groups the photos into moments: a burst of a bird taking off, or photos of the same thing from about the same spot, also when the camera moved or zoomed a little between them.
2. A vision model finds the best frames of each moment, checks their focus at full size, and scores them. It takes more than one of a moment where they show clearly different things, such as another pose.
3. It leaves out repeats, keeps the most interesting of several photos that show the same thing again within a few minutes, and, when there are too many, compares the photos with each other and keeps the best, with a variety of places, people, animals and the rest.
4. It crops each one to an interesting composition, with more room in front of an animal or a person than behind, and an image model edits it. The frame may reach a little beyond the photo where the photo cuts off a subject or what belongs to it, such as the flower a bee flies to, or leaves a subject no room, and the image model continues the scene there. The edit also takes away what only distracts, such as strangers who aren't part of the scene, a chair or a sign at the edge.
5. Image models redraw faces, so keepsake takes everyone who can be recognised from the photo itself. The vision model outlines them, keepsake puts their own pixels back into the edit, from inside up to where both show the same, and only their light follows the edit: brighter, darker, warmer or cooler over areas too large to change a feature. Small people in the background and in reflections come back as well, and animals too small for the image model to draw, such as a bird far away in a tree, which it turns into a lump. So do the words on signs where the image model changed them, and the leaves of forests, which it turns into clumps. Image models also show a photo a little larger or further to a side, so keepsake first finds where an edit shows it.
6. The vision model reviews every edit against the original, and then looks through it part by part at full size for what would bother someone: a melted person, a woven lawn, a ghost, a seam. keepsake puts such a place back from the original and looks again. Where that doesn't help, where the subject, its pose, the people or the place changed, or where the edit isn't better, it asks for another, and in the end falls back to the camera's own picture.
7. You can tell it with `--wish` what else you want to be done with a finished photo, such as another thing to remove. It finds the places that is about, has the image model make versions, checks each place close up in all of them, and takes only what changed there into the photo. Everything else stays as it is. It can't make a face sharper or change someone's clothes, because people stay as the photo shows them. Where a wish asks for that, keepsake does the rest and tells you what it left out.
8. It publishes the result to an album in [Immich](https://immich.app), each photo stacked on the camera's own picture.
9. On a page of its own you see all of it: your albums, what was taken on each day and what became of it, each edit beside the camera's picture, and every photo that was left out with the reason. There you can start a new album from a folder: keepsake chooses the photos for free, you look through the choice, and only then order the edits. Taking a photo out, putting one in, or using one instead of another happens there at once and costs nothing. You mark what should change in a photo and hand that and the order over. keepsake edits and publishes it within what you agreed to pay, and the page shows you what came of it, one new thing after the other.

keepsake never changes the photos themselves. Models see re-encoded pictures without metadata. The finished photos keep the camera's data, get a caption and a star rating, and carry IPTC's mark for photos edited with AI.

Image models invent detail. keepsake is for photos you want to look at, not for photos that have to prove something.

## Install

With Nix, use the flake's `packages.<system>.default`, which installs the `keepsake` command with the programs it needs and its agent skill in `share/keepsake/skills`.

From source on Linux, install [Bun](https://bun.sh), [ExifTool](https://exiftool.org) and [ImageMagick](https://imagemagick.org) 7, clone this repository, and run these commands in it:

```bash
bun install
bun run --filter @keepsake/cli install:user
```

Where [just](https://just.systems) is installed, `just install` runs the second command. The installer builds a standalone binary to `~/.local/bin/keepsake` and installs the agent skill to `~/.agents/skills`, where Codex and Claude Code find it. Run the commands again after pulling changes.

Publishing needs the [photos](https://github.com/davidvornholt/photos) command, signed in to your Immich.

## Sign in

GPT-6.3 Astra chooses and crops the photos at medium effort through [Codex](https://developers.openai.com/codex). Claude Opus 5.6 describes the chosen ones, marks the people and signs in them and reviews the edits through [Claude Code](https://code.claude.com). Both run on the subscription their program is signed in to, with no tools and without saving the session. That counts towards the limits of the subscription instead of costing money per photo. In place of the sessions, keepsake records only the model, tokens, time and Claude's estimated cost of each call, in `~/.claude/projects/keepsake` and `~/.codex/sessions/keepsake`, so that usage views that read the sessions, such as T3 Code's, count those calls.

Google's Nano Banana 3 edits the photos through Vertex AI, with an API key of a Google Cloud project that is bound to a service account allowed to use Vertex AI. Give your project's ID in place of `my-project-123456`:

```bash
keepsake login vertex --project my-project-123456
```

It asks for the key without showing it, or reads it from stdin, checks it, and saves it to `~/.config/keepsake/credentials.json`, readable only by you. `keepsake status` shows what this machine is signed in to.

OpenAI's GPT-Image-2.6 Sunburst edits them with `--image-model openai/gpt-image-2.6-sunburst`, after `keepsake login openai` with your own OpenAI API key. Its edits are bolder than Nano Banana's, but more often look made by AI or get something wrong. Azure works too, with `--image-model azure/<deployment>`, such as `azure/gpt-image-2.5-sunburst` for a deployment of that model under its own name, after `keepsake login azure --endpoint https://example.openai.azure.com`.

An image model's name may end with how carefully it works: `@minimal`, `@medium` or `@high` for how long Nano Banana thinks before it draws, which is `medium` unless you give another, and `@low`, `@medium`, `@high` or `@xhigh` for how carefully OpenAI's models draw, which is `xhigh` unless you give another.

Other models can choose and crop with `--model`, and do the rest with `--review-model`. `azure`, `openai`, `anthropic` and `google` use an API key, such as `azure/gpt-6.3-astra`. A subscription's model thinks with medium effort unless its name ends with another one, such as `claude/claude-opus-5-6@high`. The model that culled a shoot also picks and crops its photos.

## Use

```bash
keepsake run ~/photos/lisbon --title "Lisbon" --about "Lisbon, Portugal, May 2026" --maximum 40 --budget 30 --publish
```

`--title`, which a new shoot needs, names the album in Immich, and `--about` tells the models where and when the photos were taken. It can take hours. When it stops, run it again and it goes on where it stopped. With `--unedited` it stops before the edits. With Nano Banana 3, editing a photo or changing a finished one costs about $0.30. Culling costs nothing extra on a subscription, and about $2 per 100 photos with `azure/gpt-6.3-astra`. `--budget` limits what the edits cost, to $25 unless you give another.

`keepsake serve` serves the page on this machine, and only to it. To reach it from others, let a reverse proxy with TLS in a private network pass it on, and tell keepsake with `--address` where it is reached then; it has no login of its own. Run it as a service with a fixed `--port`, so it is always there. Only one runs on a machine: a second one refuses to start while the first runs.

- `--photos <folder>` names a folder whose folders the page offers for new albums. It can be given several times.

When you hand over edits or corrections, you can choose Nano Banana 3 through Vertex AI or GPT-Image-2.6 through OpenAI. The page shows only models whose provider you signed in to on the server and selects Nano Banana 3 by default when available. The estimate and spending limit change with your choice, and retries keep it. A wish for a first edit already on order uses the model you chose for that order.

The page carries out what you hand over itself, one step after the other in each album and within what you agreed to pay, and goes on where it stopped when it is started again. So the service needs what edits need: the key that `keepsake login` saved, Claude Code and Codex signed in, and the `photos` command with access to Immich.

`keepsake rate` and `keepsake bench` measure which vision model agrees best with your own taste: you rate some moments on the page, and each model is compared with your ratings.

Run `keepsake --help` for the commands and `keepsake <command> --help` for their options. The skill in [`apps/cli/skills/keepsake`](apps/cli/skills/keepsake/SKILL.md) tells agents how to use them.

## Develop

`bun run check` must pass before a change is done. Run the command from source with `bun apps/cli/src/app/cli.ts`. `bun browser/serve.ts 3190 source` in `apps/cli` serves the page from source with generated pictures, and reloads it when its source changes.

## License

[MIT](LICENSE) © David Vornholt
