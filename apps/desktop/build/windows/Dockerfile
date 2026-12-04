FROM electronuserland/builder@sha256:b226b27b1a7e95ad25eb3d6414ea90c56c04eb6d8329967f4d721dce50b989ff

USER root

RUN apt-get update -qq \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    xvfb=2:21.1.4-2ubuntu1.7~22.04.16 \
    xauth=1:1.1-1build2 \
  && rm -rf /var/lib/apt/lists/*

COPY apps/desktop/build/windows/entrypoint.sh /usr/local/bin/rcoding-desktop-builder
RUN chmod 0755 /usr/local/bin/rcoding-desktop-builder

ENV HOME=/builder-home \
  WINEPREFIX=/builder-home/.wine \
  XDG_RUNTIME_DIR=/builder-home/.runtime \
  WINEDLLOVERRIDES="mscoree,mshtml="

ENTRYPOINT ["/usr/local/bin/rcoding-desktop-builder"]
