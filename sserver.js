import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import WebSocket, { WebSocketServer } from 'ws';
import os from 'os';

const app = express();
app.use(express.json()); // Parse JSON body

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

// Store connected chargers
const connectedChargers = new Map();

// Logging function
function logEvent(title, data) {
  console.log("============================================");
  console.log(title);
  console.log(data);
  console.log("============================================");
}

// Get local IP
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const iface of Object.values(interfaces)) {
    for (const details of iface) {
      if (details.family === 'IPv4' && !details.internal) return details.address;
    }
  }
  return 'localhost';
}

const localIP = getLocalIP();
const PORT_HTTP = 3000;

// ✅ Attach WebSocket server to same Render port
const ocppWSS = new WebSocketServer({ server });

// ------- OCPP WebSocket Server --------
ocppWSS.on('connection', (ws, req) => {
  const chargerIP = req.socket.remoteAddress;
  console.log("⚡ Charger connected:", chargerIP);

  connectedChargers.set(chargerIP, ws);

  ws.on('message', (message) => {
    const msg = message.toString();
    logEvent("📩 Raw Message From Charger", msg);

    let data;
    try {
      data = JSON.parse(msg);
    } catch {
      logEvent("❌ Invalid OCPP JSON", msg);
      return;
    }

    const [messageTypeId, uniqueId, action, payload] = data;

    if (messageTypeId === 2) {
      switch (action) {

        case "BootNotification":
          logEvent("🚀 BootNotification", payload);
          ws.send(JSON.stringify([
            3, uniqueId,
            { status: "Accepted", currentTime: new Date().toISOString(), interval: 300 }
          ]));
          break;

        case "Heartbeat":
          logEvent("💓 Heartbeat", {});
          ws.send(JSON.stringify([
            3, uniqueId,
            { currentTime: new Date().toISOString() }
          ]));
          break;

        case "StatusNotification":
          logEvent("⚡ StatusNotification", payload);
          ws.send(JSON.stringify([3, uniqueId, {}]));
          break;

        case "StartTransaction":
          logEvent("⚡ StartTransaction", payload);
          ws.send(JSON.stringify([
            3, uniqueId,
            { transactionId: 1, idTagInfo: { status: "Accepted" } }
          ]));
          break;

        case "MeterValues":
          logEvent("🔋 MeterValues", payload);
          ws.send(JSON.stringify([3, uniqueId, {}]));
          break;

        case "StopTransaction":
          logEvent("🛑 StopTransaction", payload);
          ws.send(JSON.stringify([
            3, uniqueId,
            { idTagInfo: { status: "Accepted" } }
          ]));
          break;

        default:
          logEvent("⚠️ Unknown OCPP Action", { action, payload });
          ws.send(JSON.stringify([4, uniqueId, "NotImplemented", {}, {}]));
      }
    }
  });

  ws.on('close', () => {
    connectedChargers.delete(chargerIP);
    console.log("🔌 Charger disconnected:", chargerIP);
  });
});

// ------- Socket.io CMS Client --------
io.on('connection', (socket) => {
  console.log("📡 CMS client connected");
  socket.on('disconnect', () => console.log("CMS client disconnected"));
});

// ------- Health Check --------
app.get('/check-server', (req, res) => {
  res.status(200).json({
    status: "success",
    message: "🚀 Struj Nova Backend Server is running!",
    wsServer: "wss://struj-nova-backend-2.onrender.com"
  });
});

// ------- Remote Start --------
app.post('/start-charging', (req, res) => {
  const { chargerIP, idTag = "CMS_REMOTE_USER", connectorId = 1 } = req.body;

  const chargerSocket =
    connectedChargers.get(`::ffff:${chargerIP}`) || connectedChargers.get(chargerIP);

  if (!chargerSocket) {
    return res.status(404).json({ error: "Charger not connected" });
  }

  const uniqueId = Date.now().toString();
  const payload = { idTag, connectorId };
  const message = [2, uniqueId, "RemoteStartTransaction", payload];

  chargerSocket.send(JSON.stringify(message));

  console.log(`🚀 Sent RemoteStartTransaction to ${chargerIP}`, payload);
  res.json({ message: "Charging start command sent", payload });
});

// ------- Remote Stop --------
app.post('/stop-charging', (req, res) => {
  const { chargerIP, transactionId = 1 } = req.body;

  const chargerSocket =
    connectedChargers.get(`::ffff:${chargerIP}`) || connectedChargers.get(chargerIP);

  if (!chargerSocket) {
    return res.status(404).json({ error: "Charger not connected" });
  }

  const uniqueId = Date.now().toString();
  const payload = { transactionId };
  const message = [2, uniqueId, "RemoteStopTransaction", payload];

  chargerSocket.send(JSON.stringify(message));

  console.log(`🛑 Sent RemoteStopTransaction to ${chargerIP}`, payload);
  res.json({ message: "Charging stop command sent", payload });
});

// ------- Start Server --------
server.listen(PORT_HTTP, () => {
  console.log("✅ Backend running on  https://struj-nova-backend-2.onrender.com");
  console.log("⚡ OCPP WebSocket on  wss://struj-nova-backend-2.onrender.com");
});
