const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 5e6, // 5MB max audio blob
});

app.use(express.static(path.join(__dirname, 'public')));

// rooms[roomCode] = Set of socket ids
const rooms = {};

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('join', (roomCode) => {
    roomCode = String(roomCode).trim().toUpperCase().slice(0, 8);
    if (!roomCode) return;

    // Leave any previous room
    if (currentRoom) {
      socket.leave(currentRoom);
      if (rooms[currentRoom]) {
        rooms[currentRoom].delete(socket.id);
        io.to(currentRoom).emit('peer-left');
      }
    }

    currentRoom = roomCode;
    socket.join(roomCode);

    if (!rooms[roomCode]) rooms[roomCode] = new Set();
    rooms[roomCode].add(socket.id);

    const count = rooms[roomCode].size;
    socket.emit('joined', { room: roomCode, count });

    if (count === 2) {
      // Tell both users the room is ready
      io.to(roomCode).emit('room-ready');
    } else if (count > 2) {
      socket.emit('room-full');
      socket.leave(roomCode);
      rooms[roomCode].delete(socket.id);
      currentRoom = null;
    } else {
      socket.emit('waiting');
    }
  });

  socket.on('audio-chunk', (data) => {
    if (!currentRoom) return;
    // Relay audio to everyone else in the room
    socket.to(currentRoom).emit('audio-chunk', data);
  });

  socket.on('transmit-start', () => {
    if (!currentRoom) return;
    socket.to(currentRoom).emit('transmit-start');
  });

  socket.on('transmit-end', () => {
    if (!currentRoom) return;
    socket.to(currentRoom).emit('transmit-end');
  });

  socket.on('disconnect', () => {
    if (currentRoom && rooms[currentRoom]) {
      rooms[currentRoom].delete(socket.id);
      if (rooms[currentRoom].size === 0) {
        delete rooms[currentRoom];
      } else {
        io.to(currentRoom).emit('peer-left');
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Walkie-talkie server running at http://localhost:${PORT}`);
  console.log('For mobile access, use ngrok: npx ngrok http 3000');
});
