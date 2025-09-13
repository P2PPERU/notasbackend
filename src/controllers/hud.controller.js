// src/controllers/hud.controller.js
const { PrismaClient } = require('@prisma/client');
const { z } = require('zod');
const prisma = new PrismaClient();

// Validation schemas
const updateTablePlayersSchema = z.object({
  players: z.array(z.object({
    nick: z.string().min(1).max(50),
    position: z.number().min(1).max(9).optional(),
    stack: z.number().optional(),
    vpip: z.number().optional(),
    pfr: z.number().optional()
  }))
});

const createTableSchema = z.object({
  name: z.string().min(1).max(50),
  stake: z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000']),
  site: z.string().optional(),
  maxPlayers: z.number().min(2).max(9).optional()
});

const hudConfigSchema = z.object({
  mode: z.enum(['compact', 'table', 'auto']).optional(),
  position: z.enum(['top-right', 'top-left', 'bottom-right', 'bottom-left']).optional(),
  opacity: z.number().min(0.3).max(1).optional(),
  autoHide: z.boolean().optional(),
  showStats: z.boolean().optional(),
  showColors: z.boolean().optional()
});

// Obtener jugadores de una mesa con sus datos enriquecidos
const getTablePlayers = async (req, res) => {
  try {
    const { id: tableId } = req.params;
    const userId = req.user.id;

    // Verificar que la mesa pertenece al usuario
    const table = await prisma.table.findFirst({
      where: {
        id: tableId,
        userId,
        isActive: true
      },
      include: {
        players: {
          include: {
            player: {
              include: {
                notes: {
                  where: {
                    OR: [
                      { authorId: userId },
                      { visibility: 'PUBLIC' },
                      {
                        group: {
                          members: {
                            some: { userId }
                          }
                        }
                      }
                    ]
                  },
                  orderBy: { createdAt: 'desc' },
                  take: 1,
                  include: {
                    author: {
                      select: {
                        username: true
                      }
                    }
                  }
                },
                colors: {
                  where: {
                    OR: [
                      { authorId: userId },
                      {
                        scope: 'GROUP',
                        group: {
                          members: {
                            some: { userId }
                          }
                        }
                      }
                    ]
                  },
                  orderBy: { priority: 'desc' },
                  take: 1
                },
                _count: {
                  select: { notes: true }
                }
              }
            }
          },
          orderBy: { seatNumber: 'asc' }
        }
      }
    });

    if (!table) {
      return res.status(404).json({ error: 'Mesa no encontrada' });
    }

    // Enriquecer datos de jugadores
    const enrichedPlayers = table.players.map(tablePlayer => {
      const player = tablePlayer.player;
      const latestNote = player.notes[0];
      const colorTag = player.colors[0];

      return {
        id: player.id,
        nick: player.nick,
        seatNumber: tablePlayer.seatNumber,
        primaryTag: player.primaryTag,
        colorTag: colorTag ? {
          color: colorTag.color,
          label: colorTag.label,
          priority: colorTag.priority
        } : null,
        lastNote: latestNote ? {
          content: latestNote.content,
          confidence: latestNote.confidence,
          createdAt: latestNote.createdAt,
          author: latestNote.author.username
        } : null,
        totalNotes: player._count.notes,
        stakes: player.stakes,
        lastSeenAt: player.lastSeenAt
      };
    });

    res.json({
      table: {
        id: table.id,
        name: table.name,
        stake: table.stake,
        maxPlayers: table.players.length
      },
      players: enrichedPlayers
    });

  } catch (error) {
    console.error('Error getting table players:', error);
    res.status(500).json({ error: 'Error al obtener jugadores de la mesa' });
  }
};

// Actualizar jugadores de una mesa (desde OCR o manual)
const updateTablePlayers = async (req, res) => {
  try {
    const { id: tableId } = req.params;
    const userId = req.user.id;
    const validatedData = updateTablePlayersSchema.parse(req.body);
    const { players } = validatedData;

    // Verificar que la mesa pertenece al usuario
    const table = await prisma.table.findFirst({
      where: {
        id: tableId,
        userId,
        isActive: true
      }
    });

    if (!table) {
      return res.status(404).json({ error: 'Mesa no encontrada' });
    }

    const results = {
      updated: 0,
      created: 0,
      errors: []
    };

    // Limpiar jugadores actuales de la mesa
    await prisma.tablePlayer.deleteMany({
      where: { tableId }
    });

    // Procesar cada jugador detectado
    for (let i = 0; i < players.length; i++) {
      const playerData = players[i];
      const position = playerData.position || (i + 1);

      try {
        const nickNormalized = playerData.nick.toLowerCase().replace(/\s+/g, '');

        // Buscar o crear jugador
        let player = await prisma.player.findFirst({
          where: {
            nickNormalized,
            createdById: userId
          }
        });

        if (!player) {
          // Crear nuevo jugador
          player = await prisma.player.create({
            data: {
              nick: playerData.nick,
              nickNormalized,
              primaryTag: 'UNKNOWN',
              stakes: [table.stake],
              createdById: userId
            }
          });
          results.created++;
        } else {
          // Actualizar lastSeenAt y agregar stake si es nuevo
          const updateData = { lastSeenAt: new Date() };
          if (!player.stakes.includes(table.stake)) {
            updateData.stakes = [...player.stakes, table.stake];
          }

          await prisma.player.update({
            where: { id: player.id },
            data: updateData
          });
          results.updated++;
        }

        // Agregar jugador a la mesa
        await prisma.tablePlayer.create({
          data: {
            tableId,
            playerId: player.id,
            seatNumber: position
          }
        });

      } catch (error) {
        console.error(`Error processing player ${playerData.nick}:`, error);
        results.errors.push({
          nick: playerData.nick,
          error: error.message
        });
      }
    }

    // Actualizar timestamp de la mesa
    await prisma.table.update({
      where: { id: tableId },
      data: { updatedAt: new Date() }
    });

    // Emitir actualización vía WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`user:${userId}`).emit('table_updated', {
        tableId,
        playersCount: players.length - results.errors.length,
        timestamp: new Date()
      });
    }

    res.json({
      message: `Mesa actualizada: ${results.created} nuevos, ${results.updated} existentes`,
      ...results
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error updating table players:', error);
    res.status(500).json({ error: 'Error al actualizar jugadores' });
  }
};

// Obtener configuración HUD del usuario
const getHUDConfig = async (req, res) => {
  try {
    const userId = req.user.id;

    // Buscar configuración existente o crear una por defecto
    let config = await prisma.hUDConfig.findUnique({
      where: { userId }
    });

    if (!config) {
      config = await prisma.hUDConfig.create({
        data: {
          userId,
          mode: 'auto',
          position: 'top-right',
          opacity: 0.9,
          autoHide: false,
          showStats: true,
          showColors: true
        }
      });
    }

    res.json({ config });

  } catch (error) {
    console.error('Error getting HUD config:', error);
    res.status(500).json({ error: 'Error al obtener configuración' });
  }
};

// Actualizar configuración HUD
const updateHUDConfig = async (req, res) => {
  try {
    const userId = req.user.id;
    const validatedData = hudConfigSchema.parse(req.body);

    const config = await prisma.hUDConfig.upsert({
      where: { userId },
      update: validatedData,
      create: {
        userId,
        mode: 'auto',
        position: 'top-right',
        opacity: 0.9,
        autoHide: false,
        showStats: true,
        showColors: true,
        ...validatedData
      }
    });

    res.json({
      message: 'Configuración actualizada',
      config
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error updating HUD config:', error);
    res.status(500).json({ error: 'Error al actualizar configuración' });
  }
};

// Crear nueva mesa
const createTable = async (req, res) => {
  try {
    const userId = req.user.id;
    const validatedData = createTableSchema.parse(req.body);
    const { name, stake, site = 'WPT Global', maxPlayers = 9 } = validatedData;

    // Verificar límite de mesas activas (máximo 4 para plan SOLO, ilimitadas para TEAM/PRO)
    const activeTablesCount = await prisma.table.count({
      where: {
        userId,
        isActive: true
      }
    });

    const user = req.user;
    const maxTables = user.plan === 'FREE_TRIAL' ? 2 : 
                     user.plan === 'SOLO' ? 4 : 
                     user.plan === 'TEAM' ? 8 : 
                     20; // PRO

    if (activeTablesCount >= maxTables) {
      return res.status(403).json({ 
        error: `Máximo ${maxTables} mesas activas para tu plan ${user.plan}` 
      });
    }

    // Obtener siguiente posición disponible
    const nextPosition = activeTablesCount + 1;

    const table = await prisma.table.create({
      data: {
        name,
        stake,
        position: nextPosition,
        userId,
        isActive: true
      }
    });

    res.status(201).json({
      message: 'Mesa creada exitosamente',
      table
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error creating table:', error);
    res.status(500).json({ error: 'Error al crear mesa' });
  }
};

// Obtener mesas activas del usuario
const getActiveTables = async (req, res) => {
  try {
    const userId = req.user.id;

    const tables = await prisma.table.findMany({
      where: {
        userId,
        isActive: true
      },
      include: {
        players: {
          include: {
            player: {
              select: {
                id: true,
                nick: true,
                primaryTag: true,
                _count: {
                  select: { notes: true }
                }
              }
            }
          },
          orderBy: { seatNumber: 'asc' }
        },
        _count: {
          select: { players: true }
        }
      },
      orderBy: { position: 'asc' }
    });

    const enrichedTables = tables.map(table => ({
      id: table.id,
      name: table.name,
      stake: table.stake,
      position: table.position,
      playersCount: table._count.players,
      lastUpdate: table.updatedAt,
      players: table.players.map(tp => ({
        id: tp.player.id,
        nick: tp.player.nick,
        seatNumber: tp.seatNumber,
        primaryTag: tp.player.primaryTag,
        hasNotes: tp.player._count.notes > 0
      }))
    }));

    res.json({ tables: enrichedTables });

  } catch (error) {
    console.error('Error getting active tables:', error);
    res.status(500).json({ error: 'Error al obtener mesas activas' });
  }
};

// Eliminar mesa
const deleteTable = async (req, res) => {
  try {
    const { id: tableId } = req.params;
    const userId = req.user.id;

    const table = await prisma.table.findFirst({
      where: {
        id: tableId,
        userId
      }
    });

    if (!table) {
      return res.status(404).json({ error: 'Mesa no encontrada' });
    }

    // Eliminar mesa y sus jugadores (cascade)
    await prisma.table.delete({
      where: { id: tableId }
    });

    res.json({ message: 'Mesa eliminada' });

  } catch (error) {
    console.error('Error deleting table:', error);
    res.status(500).json({ error: 'Error al eliminar mesa' });
  }
};

module.exports = {
  getTablePlayers,
  updateTablePlayers,
  getHUDConfig,
  updateHUDConfig,
  createTable,
  getActiveTables,
  deleteTable
};