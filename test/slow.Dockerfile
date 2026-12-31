# A Linux like GitHub's for `npm run test:slow` (test/slow.ts): Chrome, git, Openboard, both versions of Node that the app works with, and what GitHub's own has that a test could find by surprise (gh, jq).
FROM ubuntu:24.04
RUN apt-get update && apt-get install -y curl ca-certificates git gh jq procps xz-utils fonts-liberation fonts-noto-color-emoji \
 && curl -fsSL -o /tmp/chrome.deb "https://dl.google.com/linux/direct/google-chrome-stable_current_$(dpkg --print-architecture).deb" && apt-get install -y /tmp/chrome.deb && rm /tmp/chrome.deb
RUN for v in 22.20.0 24.24.0; do mkdir -p /opt/node${v%%.*} && curl -fsSL "https://nodejs.org/dist/v$v/node-v$v-linux-$(dpkg --print-architecture | sed s/amd64/x64/).tar.xz" | tar -xJ -C /opt/node${v%%.*} --strip-components=1; done
RUN useradd -m -d /slow-tests runner
USER runner
WORKDIR /slow-tests
RUN curl -fsSL https://raw.githubusercontent.com/ozten/openboard/main/scripts/install.sh | sh -s -- --version v0.6.0 \
 && git config --global user.name test && git config --global user.email test@example.com && git config --global init.defaultBranch main
CMD ["sleep", "1d"]
