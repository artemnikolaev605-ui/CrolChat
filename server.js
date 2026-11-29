const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
// Увеличиваем лимит до 5 МБ для отправки фото
const io = new Server(server, { maxHttpBufferSize: 5e6 });

app.use(express.static(path.join(__dirname, 'public')));

const MAX_HISTORY = 200;
const COLORS = ['#f472b6','#60a5fa','#34d399','#fbbf24','#a78bfa','#fb7185','#22d3ee'];
const EMOJIS = ['🐰'];

const users = new Map();      
const socketUser = new Map(); 
const rooms = new Map();      
const dmIndex = new Map();    

const uid = () => Math.random().toString(36).slice(2, 10);
const dmKey = (a, b) => [a, b].sort().join('|');

function createRoom(id, type, name, members = []) {
  const room = { id, type, name, members, messages: [] };
  rooms.set(id, room);
  return room;
}

createRoom('lobby', 'public', 'Общий чат');

const isOnline = u => !!u && u.sockets.size > 0;

function onlineList() {
  return [...users.values()]
    .filter(isOnline)
    .map(u => ({ id: u.id, name: u.name, color: u.color, emoji: u.emoji }));
}

function chatFor(room, viewerId) {
  if (room.type === 'public') {
    return { id: room.id, type: 'public', name: room.name, emoji: '🌐', color: '#22c55e', messages: room.messages };
  }
  const peerId = room.members.find(m => m !== viewerId);
  const peer = users.get(peerId);
  return {
    id: room.id, type: 'dm', name: peer ? peer.name : 'Неизвестный', peer: peerId,
    emoji: peer ? peer.emoji : '❔', color: peer ? peer.color : '#8a97a8',
    online: isOnline(peer), messages: room.messages
  };
}

io.on('connection', socket => {
  socket.on('hello', ({ uid: rawUid, name } = {}) => {
    const clean = String(name || '').trim().slice(0, 24) || 'Гость';
    let id = String(rawUid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    if (!id) id = 'u' + uid();

    let user = users.get(id);
    if (!user) {
      user = { id, name: clean, color: COLORS[Math.floor(Math.random() * COLORS.length)], emoji: EMOJIS[Math.floor(Math.random() * EMOJIS.length)], sockets: new Set() };
      users.set(id, user);
    }
    user.name = clean;
    user.sockets.add(socket.id);
    socketUser.set(socket.id, id);
    socket.join('lobby');

    const chats = [chatFor(rooms.get('lobby'), id)];
    for (const room of rooms.values()) {
      if (room.type === 'dm' && room.members.includes(id)) {
        socket.join(room.id);
        chats.push(chatFor(room, id));
      }
    }

    socket.emit('init', { me: { id: user.id, name: user.name, color: user.color, emoji: user.emoji }, users: onlineList(), chats });
    io.emit('users', onlineList());
  });
  // Проверка, свободен ли ID при регистрации
  socket.on('check_id', ({ id }, callback) => {
    const cleanId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 10);
    if (!cleanId) return callback({ success: false, message: 'Некорректный ID' });
    
    const user = users.get(cleanId);
    // Если пользователь с таким ID существует и он сейчас в сети (у него есть активные сокеты) — запрещаем
    if (user && user.sockets.size > 0) {
      callback({ success: false, message: 'Этот ID уже занят другим пользователем. Придумайте другой.' });
    } else {
      callback({ success: true });
    }
  });
  socket.on('dm:open', ({ targetId } = {}) => {
    const myId = socketUser.get(socket.id);
    const me = users.get(myId);
    const target = users.get(targetId);
    if (!me || !target || targetId === myId) return;

    const key = dmKey(myId, targetId);
    let roomId = dmIndex.get(key);
    if (!roomId) {
      roomId = 'dm_' + uid();
      createRoom(roomId, 'dm', '', [myId, targetId]);
      dmIndex.set(key, roomId);
    }
    const room = rooms.get(roomId);

    socket.join(roomId);
    for (const sid of target.sockets) { const s = io.sockets.sockets.get(sid); if (s) s.join(roomId); }

    socket.emit('dm', { chat: chatFor(room, myId) });
    for (const sid of target.sockets) { const s = io.sockets.sockets.get(sid); if (s) s.emit('dm', { chat: chatFor(room, targetId) }); }
  });

    socket.on('message', ({ roomId, text, image, audio } = {}) => {
    const myId = socketUser.get(socket.id);
    const user = users.get(myId);
    const room = rooms.get(roomId);
    if (!user || !room || !socket.rooms.has(roomId)) return;

    const clean = String(text || '').replace(/\s+$/, '').slice(0, 2000);
    if (!clean.trim() && !image && !audio) return;

            const msg = { 
      id: uid(), from: myId, name: user.name, color: user.color, emoji: user.emoji, 
      text: clean, image: image || null, audio: audio || null, replyTo: replyTo || null, ts: Date.now() 
    };
    room.messages.push(msg);
    if (room.messages.length > MAX_HISTORY) room.messages.shift();
    io.to(roomId).emit('message', { roomId, msg });
  });

  socket.on('typing', ({ roomId } = {}) => {
    const myId = socketUser.get(socket.id);
    const user = users.get(myId);
    if (!user || !rooms.has(roomId) || !socket.rooms.has(roomId)) return;
    socket.to(roomId).emit('typing', { roomId, userId: myId, name: user.name });
  });
  // Удаление конкретного сообщения
  socket.on('message:delete', ({ roomId, msgId } = {}) => {
    const myId = socketUser.get(socket.id);
    const room = rooms.get(roomId);
    if (!myId || !room) return;

    // Ищем сообщение в комнате
    const msgIndex = room.messages.findIndex(m => m.id === msgId);
    
    // Если нашли и это сообщение написал именно этот пользователь — удаляем
    if (msgIndex !== -1 && room.messages[msgIndex].from === myId) {
      room.messages.splice(msgIndex, 1);
      // Сообщаем всем в комнате, что сообщение удалено
      io.to(roomId).emit('message:deleted', { roomId, msgId });
    }
  });
  socket.on('chat:delete', ({ roomId } = {}) => {
    const myId = socketUser.get(socket.id);
    const room = rooms.get(roomId);
    if (!myId || !room || room.type === 'public') return;
    room.messages = [];
    io.to(roomId).emit('chat:cleared', { roomId });
  });

  socket.on('user:rename', ({ name } = {}) => {
    const myId = socketUser.get(socket.id);
    const user = users.get(myId);
    if (!user) return;
    const clean = String(name || '').trim().slice(0, 24);
    if (!clean) return;
    user.name = clean;
    for (const room of rooms.values()) {
      for (const msg of room.messages) { if (msg.from === myId) msg.name = clean; }
    }
    io.emit('users', onlineList());
  });

  socket.on('user:find', ({ targetId } = {}) => {
    const myId = socketUser.get(socket.id);
    if (!myId) return;
    const cleanId = String(targetId || '').trim();
    if (!cleanId || cleanId === myId) return;
    const target = users.get(cleanId);
    if (target) {
      socket.emit('user:found', { user: { id: target.id, name: target.name, color: target.color, emoji: target.emoji, online: isOnline(target) } });
    } else {
      socket.emit('user:not_found', { targetId: cleanId });
    }
  });

  socket.on('disconnect', () => {
    const myId = socketUser.get(socket.id);
    socketUser.delete(socket.id);
    const user = users.get(myId);
    if (user) user.sockets.delete(socket.id);
    io.emit('users', onlineList());
  });
});

server.listen(PORT, () => {
  console.log("🐇 CrolChat запущен на порту " + PORT);
});
