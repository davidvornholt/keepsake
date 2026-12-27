---
name: keepsake
description: Turn a folder of the user's photos into a small album with the keepsake command, which chooses, crops and edits photos and publishes them to Immich. Use when the user wants a shoot culled, its best photos chosen, rated, edited or published, asks why a photo is or isn't in the album, asks about what they marked, ordered or handed over on keepsake's page or gives you a link to it, or wants vision or image models compared on their photos. Not for photos already in Immich, which the photos skill covers.
---

# keepsake

`keepsake <command> --help` gives the options and their defaults. Read both the JSON result on stdout and the progress messages on stderr. Errors are `{"error":{"tag","message"}}` on stderr with exit 1, or 2 for invalid arguments. The source folder stays unchanged. Find the results in the `folder` that `keepsake shoots` prints.

## Rules

- keepsake sends the photos to the model providers, so use it only on a folder the user's own message names, and never copy photos or what they show into files, commits or issues.
- The default vision model (Codex) and review model (Claude Code) use the user's subscriptions. If either hits a limit, retry the photos listed under `failed` once the limit resets. A level after `@` sets a model's effort, such as `claude/claude-opus-5-6@high`.
- The default image model, Nano Banana 3 through Vertex AI, is often busy. After about half an hour of retries, keepsake lists the photo under `failed`. Wait a few minutes before trying again. `--image-model openai/gpt-image-2.6-sunburst` edits more boldly, but more often looks made by AI or gets something wrong, and the review doesn't notice that look. For a bolder look of one photo, try a wish first.
- Editing costs about $0.30 per photo and per change to a finished one, twice that when a place needs a second attempt. Culling with an API key, such as `azure/gpt-6.3-astra`, costs about $2 per 100 photos. Scanning is free, so scan first, tell the user what the rest will cost, and go on only once they agree or name a budget. The edit budget excludes other steps such as culling. An unknown price blocks `edit` and `run` but appears as zero elsewhere.
- Set `--budget` to the approved amount for edits. Each invocation gets a fresh allowance. To resume, repeat the command with only the unspent amount, even after an interruption or a subscription limit. If $3 of $5 is spent, use `--budget 2`. Stop if nothing remains. Photos that would exceed the limit appear under `overBudget`. Picked photos and photos of a mark that the user takes out on the page before their edit begins appear under `takenOut`, unedited and uncharged.
- On `NotSignedIn`, ask the user to run `keepsake login <provider>` in their own terminal (Azure needs `--endpoint`, Vertex `--project`), or to sign in to Claude Code or Codex. Never ask for a key in the chat, and never read or print the credentials file.
- Publish only when the user asks for it.

## From a folder to an album

Run `keepsake run <folder> --title "<album name>" --about "<place, region, country, month and year>"` in the background. Use the English name of the place or event, such as “Mainau Island”, or the local name if there is no common English one. Omit the date and country. Always give `--about`. If the camera kept home time on a trip, give the destination's `--time-zone`, such as `Asia/Tokyo`. Only photos with a recorded UTC offset can be adjusted. Use either `--unedited` to let the user review the picks before editing or `--publish` to upload the finished photos. Culling 900 photos takes about ten minutes, and each edit a few minutes.

The steps are also commands of their own: `scan`, `cull`, `pick`, `edit`, `explain` and `publish`. Models score generously, so few photos get more than 8; for an album of a certain size, give `pick` a `--maximum` together with a lower `--minimum-score`, such as 5.

A shoot's first `publish` joins the user's own album with its title, or makes one. When `photos` can't tell whose an album of that name is, it publishes nothing: ask the user whether it is theirs before you name it with `--album`. When several albums have the name, ask the user to rename all but one in Immich, choose another with `--album`, or retitle the shoot with `scan <folder> --name <shoot> --title "<title>"`. `publish` doesn't put back what the user took out of the album in Immich unless it is named.

`show <shoot>` says where a shoot stands, and `show <shoot> <photo>` gives everything about one photo, with its `link` on the page. Before you call photos done, look at a few yourself, and at every one with people close up beside the camera's picture: their edges should look natural, with no halo and no second outline.

Only one command at a time works on a shoot; another stops with `ShootBusy` and changes nothing. So publish after the edits have ended.

## The page

`keepsake serve` serves a page where the user looks through their albums, starts new ones, changes the choice, marks what should change and hands over orders. The page carries out what they hand over itself, within what they agreed to pay. Only one `serve` runs on a machine, and another stops with `ServerRunning`; where it runs as a service, restart that instead.

- Link to photos with the `link` that `show` and `marks` give instead of naming files. It is null while the page isn't served.
- When the user asks how far something they handed over is, `marks <shoot>` lists what the page is still carrying out, and `--all` adds what was answered. Leave carrying it out to the page, and link them to it.
- When they ask you in the chat to carry out a mark, run `edit <shoot> --mark <id> --budget <what is left>`, with `--wish` if the note needs to be clearer, and then `publish <shoot> --mark <id>`.
- When they tell you in the chat to take a photo out, run `take-out` with their reason in `--because`, so the page shows it.

## Changing the result

- Other or more photos: `pick` with another score or maximum, then `edit` and `publish` again. Name photos that weren't picked, such as another frame of a burst, in both `edit` and `publish`.
- A change to a finished photo: `edit <shoot> <photo> --wish "<what the user wants>"`, then `publish <shoot> <photo>`. It changes only the places the wish is about, or all of the photo in its frame for a wish such as warmer light, and lists under `notDone` what didn't work. Look at the changed places close up, beside the photo before. Only the camera's picture still shows what keepsake removed, so a wish to have it back changes all of the photo; say so when keepsake removed somebody the user may want back.
- Another frame, such as more room around the subject: `edit <shoot> <photo> --again --wish "<everything the user wants of the photo>"`, then `publish <shoot> <photo>`. `--again` alone makes another attempt with the earlier wishes.

`publish` moves the upload it replaced to Immich's trash, which keeps it for a month, and lists it under `outdated`. It trashes no upload that keepsake didn't make or that another shoot or any other album still uses. `inOtherAlbums` lists those it kept only because the user had put them into another album in Immich. `stillInAlbum` lists earlier versions that the album still shows.

## Comparing vision models

`rate <shoot>` asks the user on the page to rate moments; give them the printed `link`, and never rate for them. `bench <shoot> --model <a> --model <b>` then asks each model about the rated moments, at the price of culling them. Choose by `keepAccuracy`, where 0.5 is guessing. When two models come out close, run `cull <shoot> --model` with both, last with the one that should stay the shoot's judge, then `rate <shoot> --between <a> --between <b>` and `bench` again. Only the difference between those two counts then, since both score lower on such moments.

## Comparing image models

Start with a picked shoot with no edits. A different image model still reuses finished edits. Prepare the shoot with `edit <shoot> --model codex/gpt-6.3-astra --budget 0.01`, which crops and describes the picked photos on the subscriptions. Check that every pick appears under `overBudget` before copying. Copy its folder once per image model, give each copy its own `name` in its `shoot.json`, and run `edit <copy> --image-model <provider/model>` on each. `rate-edits <shoot> <shoot> …` asks the user on the page to judge the edits blind; give them the `link`, and never judge for them. Run it again after more edits finished: it keeps the answers. `--results` sums up each shoot.
