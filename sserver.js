import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import WebSocket, { WebSocketServer } from 'ws';
import os from 'os';

const app = express();
app.use(express.json()); // ✅ Parse JSON body in API requests

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

// 🗺️ Store connected chargers (key: IP, value: WebSocket)
const connectedChargers = new Map();

// 🔍 Function to get local IP address
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const iface of Object.values(interfaces)) {
    for (const details of iface) {
      if (details.family === 'IPv4' && !details.internal) {
        return details.address;
      }
    }
  }
  return 'localhost';
}

const localIP = getLocalIP();
const PORT_HTTP = 3000;
const PORT_WS = 8081;

// --- OCPP WebSocket Server (for EV Chargers) ---
const ocppWSS = new WebSocketServer({ port: PORT_WS });
ocppWSS.on('connection', (ws, req) => {
  const chargerIP = req.socket.remoteAddress;
  console.log('⚡ Charger connected:', chargerIP);

  // Store charger connection
  connectedChargers.set(chargerIP, ws);

  ws.on('message', (message) => {
    const msg = message.toString();
    console.log('📩 Message from charger:', msg);
    io.emit('charger-data', msg);

    let data;
    try {
      data = JSON.parse(msg);
    } catch (e) {
      console.log("❌ Invalid OCPP message format");
      return;
    }

    // OCPP message format: [messageTypeId, uniqueId, action, payload]
    const [messageTypeId, uniqueId, action, payload] = data;

    if (messageTypeId === 2) {
      switch (action) {
        case "BootNotification":
          console.log("🚀 BootNotification received:", payload);
          ws.send(JSON.stringify([
            3, uniqueId,
            { status: "Accepted", currentTime: new Date().toISOString(), interval: 300 }
          ]));
          break;

        case "Heartbeat":
          console.log("💓 Heartbeat received");
          ws.send(JSON.stringify([
            3, uniqueId,
            { currentTime: new Date().toISOString() }
          ]));
          break;

        case "StatusNotification":
          console.log("⚡ Status Update:", payload);
          io.emit('charger-status', payload);
          ws.send(JSON.stringify([3, uniqueId, {}]));
          break;

        case "StartTransaction":
          console.log("⚡ Charging Started:", payload);
          io.emit('charger-status', { status: 'charging', data: payload });
          ws.send(JSON.stringify([
            3, uniqueId,
            { transactionId: 1, idTagInfo: { status: "Accepted" } }
          ]));
          break;

        case "MeterValues":
          console.log("🔋 MeterValues:", JSON.stringify(payload));
          io.emit('charger-meter', payload);
          ws.send(JSON.stringify([3, uniqueId, {}]));
          break;

        case "StopTransaction":
          console.log("🛑 Charging Stopped:", payload);
          io.emit('charger-status', { status: 'stopped', data: payload });
          ws.send(JSON.stringify([
            3, uniqueId,
            { idTagInfo: { status: "Accepted" } }
          ]));
          break;

        default:
          console.log("⚠️ Unknown Action:", action);
          ws.send(JSON.stringify([4, uniqueId, "NotImplemented", {}, {}]));
      }
    }
  });

  ws.on('close', () => {
    connectedChargers.delete(chargerIP);
    console.log('🔌 Charger disconnected:', chargerIP);
    io.emit('charger-status', { status: 'disconnected', ip: chargerIP });
  });
});

// --- Socket.io for CMS Frontend ---
io.on('connection', (socket) => {
  console.log('📡 CMS client connected');
  socket.on('disconnect', () => console.log('CMS client disconnected'));
});



// --- Health Check Endpoint ---
app.get('/check-server', (req, res) => {
  res.status(200).json({
    status: 'success',
    message: '🚀 Struj Nova Backend Server is running fine!',
    httpServer: `http://${localIP}:${PORT_HTTP}`,
    wsServer: `ws://${localIP}:${PORT_WS}`
  });
});



// --- Remote Start API ---
app.post('/start-charging', (req, res) => {
  const { chargerIP, idTag = "CMS_REMOTE_USER", connectorId = 1 } = req.body;

  const chargerSocket = connectedChargers.get(`::ffff:${chargerIP}`) || connectedChargers.get(chargerIP);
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

// --- Remote Stop API ---
app.post('/stop-charging', (req, res) => {
  const { chargerIP, transactionId = 1 } = req.body;

  const chargerSocket = connectedChargers.get(`::ffff:${chargerIP}`) || connectedChargers.get(chargerIP);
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

server.listen(PORT_HTTP, () => {
  console.log(`✅ Backend running on http://${localIP}:${PORT_HTTP}`);
  console.log(`⚡ OCPP WebSocket server running at ws://${localIP}:${PORT_WS}`);
  console.log(`🔗 Use this OCPP URL in charger: ws://${localIP}:${PORT_WS}`);
});
