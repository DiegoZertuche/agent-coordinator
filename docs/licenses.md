# What it's built from

The app itself is under the [MIT license](../LICENSE). It comes with these, each under a license of its own:

| What | Where | License |
|---|---|---|
| [T3 Code](https://github.com/pingdotgg/t3code)'s client code, unchanged, with the 66 packages it needs | `vendor/t3-client/client.js` | MIT, all of them. The full texts, with their authors, are in [`vendor/t3-client/LICENSE`](../vendor/t3-client/LICENSE) |
| [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), a font | `page/fonts/`, and inside the mockups in `docs/look/` | [SIL Open Font License 1.1](../page/fonts/OFL-bricolagegrotesque.txt) |
| [IBM Plex Mono](https://github.com/IBM/plex), a font | `page/fonts/`, and inside the mockups in `docs/look/` | [SIL Open Font License 1.1](../page/fonts/OFL-ibmplexmono.txt) |

`npm install` downloads these from npm. They aren't in this repo, and all but one bring their license along in `node_modules/`:

| Package | For | License |
|---|---|---|
| [markdown-it](https://github.com/markdown-it/markdown-it) | Showing replies safely | MIT |
| └ [argparse](https://github.com/nodeca/argparse) | | Python-2.0 |
| └ [entities](https://github.com/fb55/entities) | | BSD-2-Clause |
| └ [linkify-it](https://github.com/markdown-it/linkify-it), [mdurl](https://github.com/markdown-it/mdurl), [punycode.js](https://github.com/mathiasbynens/punycode.js), [uc.micro](https://github.com/markdown-it/uc.micro) | | MIT |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | The QR code for a phone | MIT, says its `package.json`. It brings no license text |
| [playwright-core](https://github.com/microsoft/playwright) | Only for the browser tests and the pictures | Apache-2.0 |

T3 Code, Claude Code and Tailscale aren't part of this app. You install them yourself, under their own terms. Their names belong to their owners, and this project has no connection to them.
