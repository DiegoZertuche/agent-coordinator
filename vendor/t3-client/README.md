# T3's own client code

`client.js` is generated. It bundles the parts of T3 Code's client that connect to T3, follow a thread and merge its history, so this app behaves like T3's own window. Nothing in it is changed.

- Source: https://github.com/pingdotgg/t3code, tag `v0.1.18`, commit `54edf6af83e72fefa86c2977afdd762b9075101c`
- SHA-256: `0be84290df481e78cdb8aa035aa48dafee3e119c34545e6d22f6cf37d341fae7`
- License: MIT, see `LICENSE`, which also lists the bundled packages
- `entry.ts` says what is taken from T3
- It also works with a T3 0.1.16 server. `TESTED` in `src/t3.ts` lists the versions that passed all checks. For any other one the page shows a line.

## Rebuild

```sh
vendor/t3-client/build.sh              # downloads the source from GitHub
vendor/t3-client/build.sh <checkout>   # or uses a checkout you already have
```

The same source gives the same file.

## For another T3 version

Nothing here needs the new T3 installed.

1. Download its release from T3's GitHub, check it against `SHA256SUMS`, and unpack it in an empty temporary folder.
2. Change the tag and commit in `build.sh` (also in its first line for `client.js`) and here, rebuild, and run `npm test`.
3. Run the checks in `test/live/` with `T3_UNDER_TEST=<the unpacked t3>`, and once more with the installed one. `PORTS_UP=60` moves all their ports, so both can run at the same time.
4. Run `node test/live/update.ts <the unpacked t3>`. It updates a throwaway T3 on the same data, with the app off and with the app running.
5. Put the version in `BUILT_FOR` in `src/t3.ts`, and keep the older ones that passed in `TESTED`.
