"""
Live SolidCraft MCP Bridge Client (JSON-RPC 2.0 over stdio).
Connects either to a live running SolidCraft desktop window:
    solidcraft --control 7878
    solidcraft-cli mcp --connect 127.0.0.1:7878
or to a headless SolidCraft instance:
    solidcraft-cli mcp
"""
import json
import subprocess
import sys
import os


class SolidCraftLiveBridge:
    def __init__(self, cli_bin="solidcraft-cli", connect_addr="127.0.0.1:7878", headless=False):
        self.cli_bin = cli_bin
        self.connect_addr = connect_addr
        self.headless = headless
        self.proc = None
        self._req_id = 0

    def start(self):
        args = [self.cli_bin, "mcp"]
        if not self.headless and self.connect_addr:
            args.extend(["--connect", self.connect_addr])
        self.proc = subprocess.Popen(
            args,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1
        )
        self._send_rpc("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "antigravity-solidcraft-agent", "version": "1.0.0"}
        })

    def _send_rpc(self, method, params=None):
        self._req_id += 1
        payload = {
            "jsonrpc": "2.0",
            "id": self._req_id,
            "method": method,
            "params": params or {}
        }
        if not self.proc:
            raise RuntimeError("SolidCraft MCP process is not started.")
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        return json.loads(line) if line else {}

    def call_tool(self, tool_name, arguments=None):
        return self._send_rpc("tools/call", {
            "name": tool_name,
            "arguments": arguments or {}
        })

    def execute_command(self, command_id, params=None):
        return self.call_tool("execute", {"command": command_id, "params": params or {}})

    def execute_batch(self, commands_list):
        """Executes an atomic batch of SolidCraft commands with automatic rollback on failure."""
        return self.call_tool("batch", {"commands": commands_list})

    def measure(self):
        return self.call_tool("measure", {})

    def body_topology(self):
        return self.call_tool("body_topology", {})

    def screenshot(self, out_path):
        return self.call_tool("screenshot", {"path": out_path})

    def export_step(self, out_path):
        return self.call_tool("export", {"path": out_path, "format": "step"})

    def close(self):
        if self.proc:
            self.proc.terminate()
            self.proc = None
