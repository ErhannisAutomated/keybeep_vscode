import * as vscode from "vscode";
import * as net from "net";
import * as path from "path";

let socket: net.Socket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let statusBar: vscode.StatusBarItem;
let echoEnabled = false;
let echoDisposable: vscode.Disposable | undefined;

function getSocketPath(): string {
  const configured = vscode.workspace
    .getConfiguration("keybeep")
    .get<string>("socketPath");
  if (configured) {
    return configured;
  }
  const xdg = process.env.XDG_RUNTIME_DIR;
  if (xdg) {
    return path.join(xdg, "keybeep.sock");
  }
  return "/tmp/keybeep.sock";
}

function updateStatusBar(): void {
  if (!socket || socket.destroyed) {
    statusBar.text = "$(debug-disconnect) KeyBeep: disconnected";
    statusBar.tooltip = "KeyBeep is not connected to the daemon";
  } else {
    const echo = echoEnabled ? "echo ON" : "echo OFF";
    statusBar.text = `$(pass) KeyBeep: ${echo}`;
    statusBar.tooltip = `Connected to keybeep — keystroke echo ${echo}`;
  }
}

function sendBytes(data: Buffer): void {
  if (socket && !socket.destroyed) {
    socket.write(data);
  }
}

function connectSocket(): void {
  if (reconnectTimer !== undefined) {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }

  const sockPath = getSocketPath();
  socket = net.createConnection(sockPath);

  socket.on("connect", () => {
    updateStatusBar();
  });

  socket.on("error", () => {
    // handled by 'close'
  });

  socket.on("close", () => {
    socket = null;
    updateStatusBar();
    reconnectTimer = setTimeout(connectSocket, 5000);
  });
}

function readCurrentLine(): void {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const line = editor.document.lineAt(editor.selection.active.line).text;
  if (line.length > 0) {
    sendBytes(Buffer.from(line, "utf-8"));
  }
}

function readSurrounding(): void {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const pos = editor.selection.active;
  const line = editor.document.lineAt(pos.line).text;
  const buf: number[] = [];
  if (pos.character > 0) {
    buf.push(line.charCodeAt(pos.character - 1));
  }
  if (pos.character < line.length) {
    buf.push(line.charCodeAt(pos.character));
  }
  if (buf.length > 0) {
    sendBytes(Buffer.from(buf));
  }
}

function toggleEcho(): void {
  echoEnabled = !echoEnabled;
  if (echoEnabled) {
    echoDisposable = vscode.workspace.onDidChangeTextDocument((e) => {
      for (const change of e.contentChanges) {
        if (change.text.length > 0) {
          sendBytes(Buffer.from(change.text, "utf-8"));
        }
      }
    });
  } else {
    echoDisposable?.dispose();
    echoDisposable = undefined;
  }
  updateStatusBar();
}

export function activate(context: vscode.ExtensionContext): void {
  statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBar.show();

  connectSocket();

  context.subscriptions.push(
    statusBar,
    vscode.commands.registerCommand("keybeep.readLine", readCurrentLine),
    vscode.commands.registerCommand("keybeep.readSurrounding", readSurrounding),
    vscode.commands.registerCommand("keybeep.toggleEcho", toggleEcho),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("keybeep.socketPath")) {
        socket?.destroy();
        connectSocket();
      }
    })
  );

  updateStatusBar();
}

export function deactivate(): void {
  if (reconnectTimer !== undefined) {
    clearTimeout(reconnectTimer);
  }
  echoDisposable?.dispose();
  socket?.destroy();
}
