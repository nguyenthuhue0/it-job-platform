import { io } from 'socket.io-client';

class SocketService {
  constructor() {
    this.socket = null;
    this.connected = false;
    this.token = null;
  }

  connect(token) {
    // one socket per tab and account (also while it is still connecting)
    if (this.socket && this.token === token) {
      return this.socket;
    }
    this.disconnect();
    this.token = token;

    const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

    this.socket = io(SOCKET_URL, {
      auth: {
        token: token
      },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: Infinity
    });

    this.socket.on('connect', () => {
      console.log('Socket connected:', this.socket.id);
      this.connected = true;
    });

    this.socket.on('disconnect', () => {
      console.log('Socket disconnected');
      this.connected = false;
    });

    this.socket.on('connect_error', (error) => {
      console.error('Socket connection error:', error);
    });

    return this.socket;
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.connected = false;
      this.token = null;
    }
  }

  // Join conversation room
  joinConversation(conversationId) {
    if (this.socket?.connected) {
      this.socket.emit('join_conversation', conversationId);
    }
  }

  // Leave conversation room
  leaveConversation(conversationId) {
    if (this.socket?.connected) {
      this.socket.emit('leave_conversation', conversationId);
    }
  }

  // Send message
  sendMessage(messageData) {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) {
        reject(new Error('Chưa kết nối máy chủ'));
        return;
      }

      this.socket.emit('send_message', messageData, (response) => {
        if (response.success) {
          resolve(response);
        } else {
          reject(new Error(response.error || 'Không gửi được tin nhắn'));
        }
      });
    });
  }

  // Mark message as read
  markAsRead(messageId) {
    if (this.socket?.connected) {
      this.socket.emit('mark_as_read', { messageId });
    }
  }

  // Typing indicator
  startTyping(receiverId) {
    if (this.socket?.connected) {
      this.socket.emit('typing_start', { receiverId });
    }
  }

  stopTyping(receiverId) {
    if (this.socket?.connected) {
      this.socket.emit('typing_stop', { receiverId });
    }
  }

  // Ask the server who is online now; re-asks after every (re)connect.
  // Returns an unsubscribe function.
  watchOnlineUsers(callback) {
    const socket = this.socket;
    if (!socket) return () => {};
    const ask = () => socket.emit('get_online_users', (ids) => callback(Array.isArray(ids) ? ids : []));
    if (socket.connected) ask();
    socket.on('connect', ask);
    return () => socket.off('connect', ask);
  }

  // Event listeners
  onNewMessage(callback) {
    if (this.socket) {
      this.socket.on('new_message', callback);
    }
  }

  onMessageRead(callback) {
    if (this.socket) {
      this.socket.on('message_read', callback);
    }
  }

  onTyping(callback) {
    if (this.socket) {
      this.socket.on('user_typing', callback);
    }
  }

  onUserStatusChange(callback) {
    if (this.socket) {
      this.socket.on('user_status_change', callback);
    }
  }

  // Remove listeners
  off(event, callback) {
    if (this.socket) {
      this.socket.off(event, callback);
    }
  }

  getSocket() {
    return this.socket;
  }

  isConnected() {
    return this.connected && this.socket?.connected;
  }
}

export default new SocketService();
