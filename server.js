const msg = {
  id: uid(),
  from: myId,
  name: user.name,
  color: user.color,
  emoji: user.emoji,
  text: clean,
  ts: Date.now()
};

room.messages.push(msg);
if (room.messages.length > MAX_HISTORY) room.messages.shift();

io.to(roomId).emit('message', { roomId, msg });
});

/* --- «печатает…» --- */
socket.on('typing', ({ roomId } = {}) => {
const myId = socketUser.get(socket.id);
const user = users.get(myId);
if (!useru => ({ id: u.id, name: u.!socket.rooms.has(roomId)) return;
socket.to(roomId).emit('typing', { roomId, userId: myId, name: user.name });
});

/* --- выход --- */
socket.on('disconnect', () => {
const myId = socketUser.get(socket.id);
socketUser.delete(socket.id);
const user = users.get(myId);
if (user) user.sockets.delete(socket.id);
io.emit('users', onlineList());
});
});

server.listen(PORT, () => {
console.log(🐰 CrolChat запущен: http://localhost:${PORT});
});
