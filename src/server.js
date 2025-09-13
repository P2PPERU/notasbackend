// src/server.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const { createServer } = require('http');
const { Server } = require('socket.io');

// Import routes
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const playerRoutes = require('./routes/player.routes');
const noteRoutes = require('./routes/note.routes');
const groupRoutes = require('./routes/group.routes');
const tableRoutes = require('./routes/table.routes');
const ocrRoutes = require('./routes/ocr.routes');
const colorRoutes = require('./routes/color.routes');
const importRoutes = require('./routes/import.routes');
const hudRoutes = require('./routes/hud.routes');

// Import middleware
const { errorHandler } = require('./middleware/error.middleware');
const { verifyToken } = require('./middleware/auth.middleware');

const app = express();
const httpServer = createServer(app);

// Socket.io setup for real-time features
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true
  }
});

// Basic middleware
app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP'
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50, // limit auth attempts
  message: 'Too many authentication attempts'
});

const importLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // limit import attempts
  message: 'Too many import attempts'
});

app.use('/api/', limiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/import/', importLimiter);

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development'
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', verifyToken, userRoutes);
app.use('/api/players', verifyToken, playerRoutes);
app.use('/api/notes', verifyToken, noteRoutes);
app.use('/api/groups', verifyToken, groupRoutes);
app.use('/api/tables', verifyToken, tableRoutes);
app.use('/api/ocr', verifyToken, ocrRoutes);
app.use('/api/colors', verifyToken, colorRoutes);
app.use('/api/import', verifyToken, importRoutes);
app.use('/api/hud', verifyToken, hudRoutes);

// Socket.io connection handling
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  // Join user to their personal room
  socket.on('authenticate', async (token) => {
    try {
      const userId = await verifySocketToken(token);
      socket.userId = userId;
      socket.join(`user:${userId}`);
      
      // Join user to their groups
      const userGroups = await getUserGroups(userId);
      userGroups.forEach(group => {
        socket.join(`group:${group.id}`);
      });
      
      socket.emit('authenticated', { userId });
    } catch (error) {
      socket.emit('auth_error', { message: 'Invalid token' });
    }
  });

  // Handle joining a specific table room
  socket.on('join_table', (tableId) => {
    if (socket.userId) {
      socket.join(`table:${tableId}`);
      console.log(`User ${socket.userId} joined table ${tableId}`);
    }
  });

  // Handle leaving a table room
  socket.on('leave_table', (tableId) => {
    if (socket.userId) {
      socket.leave(`table:${tableId}`);
      console.log(`User ${socket.userId} left table ${tableId}`);
    }
  });

  // Broadcast new note to group members
  socket.on('new_group_note', async (data) => {
    if (socket.userId) {
      io.to(`group:${data.groupId}`).emit('note_added', {
        ...data,
        authorId: socket.userId,
        timestamp: new Date()
      });
    }
  });

  // Handle HUD updates
  socket.on('hud_update', async (data) => {
    if (socket.userId) {
      io.to(`user:${socket.userId}`).emit('hud_updated', {
        ...data,
        timestamp: new Date()
      });
    }
  });

  // Handle color updates
  socket.on('color_update', async (data) => {
    if (socket.userId) {
      // Notify user's groups about color changes if it's a group color
      if (data.scope === 'GROUP' && data.groupId) {
        io.to(`group:${data.groupId}`).emit('color_updated', {
          ...data,
          userId: socket.userId,
          timestamp: new Date()
        });
      } else {
        io.to(`user:${socket.userId}`).emit('color_updated', {
          ...data,
          timestamp: new Date()
        });
      }
    }
  });

  // Handle table player updates (for HUD real-time sync)
  socket.on('table_players_update', async (data) => {
    if (socket.userId) {
      io.to(`table:${data.tableId}`).emit('players_updated', {
        tableId: data.tableId,
        players: data.players,
        updatedBy: socket.userId,
        timestamp: new Date()
      });
    }
  });

  // Handle import progress updates
  socket.on('import_progress', async (data) => {
    if (socket.userId) {
      io.to(`user:${socket.userId}`).emit('import_status', {
        ...data,
        timestamp: new Date()
      });
    }
  });

  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
  });
});

// Make io accessible to routes
app.set('io', io);

// Error handling middleware (must be last)
app.use(errorHandler);

// Start server
const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🎨 Color System: Enabled`);
  console.log(`📊 Import System: Enabled`);
  console.log(`🎯 HUD System: Enabled`);
});

// Helper functions for socket
async function verifySocketToken(token) {
  const jwt = require('jsonwebtoken');
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  return decoded.userId;
}

async function getUserGroups(userId) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  
  const groups = await prisma.groupMember.findMany({
    where: { userId },
    include: { group: true }
  });
  
  await prisma.$disconnect();
  return groups.map(gm => gm.group);
}

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  httpServer.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT signal received: closing HTTP server');
  httpServer.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
});