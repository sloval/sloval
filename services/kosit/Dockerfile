# syntax=docker/dockerfile:1.7.1@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
# The KoSIT validator as a daemon, with its configuration for Peppol BIS Billing 3.0.21: the UBL 2.1
# XSD, the EN 16931 Schematron and the Peppol Schematron. It pins the same validator and
# configuration as scripts/kosit-lib.ts; update both together. The Java image is pinned by digest, so
# it gets security fixes only when the pin moves; the weekly check (pnpm peppol-watch) says when to.
#
# POST a UBL invoice to / and the response is KoSIT's report: 200 when acceptable, 406 when not
# (including when no scenario applies, as for e-SLOG), 422 when it isn't well-formed XML.
# GET /server/health checks the daemon.
# It has no access control, so keep it on an internal network.

# The validator and the unpacked configuration are put together in /kosit, where one chmod makes
# them readable for the daemon's user. The COPY below then creates /opt/kosit with mode 755.
# Neither ADD nor COPY gets --chmod: from BuildKit 0.21 (Docker 28.1) it also sets the mode of every
# folder they create, and a folder with mode 644 can't be entered.
FROM alpine:3.24.2@sha256:294b683cb724975bec92580e1e685676bd4b50bda910ddb8c51d4cabeaec77e6 AS files
ADD --checksum=sha256:799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9 \
    https://github.com/itplr-kosit/validator/releases/download/v1.6.3/validator-1.6.3-standalone.jar \
    /kosit/validator.jar
ADD --checksum=sha256:399395de5f6240a76ccc5751e4ee9dd329e37f5f7cfe4ee5c93188294ce8cd68 \
    https://github.com/itplr-kosit/validator-configuration-bis/releases/download/release-3.0.21/validation-configuration-bis-3.0.21.zip \
    /tmp/configuration.zip
RUN mkdir /kosit/configuration \
 && unzip -q /tmp/configuration.zip -d /kosit/configuration \
 && chmod -R a+rX,go-w /kosit

FROM eclipse-temurin:21.0.13.1_2-jre-noble@sha256:4a673699672c04b06a19246c9e8e9ddfc2ef1bfc92a9a0848700703029a4f28b
COPY --from=files /kosit /opt/kosit
USER 65534:65534
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-XX:+ExitOnOutOfMemoryError", \
            "-jar", "/opt/kosit/validator.jar", \
            "--scenarios", "/opt/kosit/configuration/scenarios.xml", "--repository", "/opt/kosit/configuration", \
            "--daemon", "--disable-gui", "--host", "0.0.0.0", "--port", "8080"]
