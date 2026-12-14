#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createSlovalServer } from '../server.ts';

// The local MCP server over stdio, for Claude Desktop, Cursor and other clients on the user's machine.
// It works offline. stdout carries the protocol, so nothing else may write to it. It may read image files
// for upn_qr_parse, as it runs on the user's machine with their rights; SLOVAL_LOCAL_FILES=off stops
// that, for anyone who serves it to other machines through a bridge.

const localFiles = process.env.SLOVAL_LOCAL_FILES !== 'off';
const handle = serveStdio(() => createSlovalServer({ localFiles }));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void handle.close();
  });
}
