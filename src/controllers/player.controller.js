// src/controllers/player.controller.js
const { PrismaClient } = require('@prisma/client');
const { z } = require('zod');
const prisma = new PrismaClient();

// Validation schemas
const createPlayerSchema = z.object({
  nick: z.string().min(1).max(50),
  primaryTag: z.enum(['FISH', 'REG', 'SHARK', 'NIT', 'LAG', 'TAG', 'MANIAC', 'STATION', 'UNKNOWN']).optional(),
  stakes: z.array(z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000'])).optional(),
  initialNote: z.string().optional()
});

const updatePlayerSchema = z.object({
  primaryTag: z.enum(['FISH', 'REG', 'SHARK', 'NIT', 'LAG', 'TAG', 'MANIAC', 'STATION', 'UNKNOWN']).optional(),
  stakes: z.array(z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000'])).optional()
});

// Crear jugador
const createPlayer = async (req, res) => {
  try {
    const validatedData = createPlayerSchema.parse(req.body);
    const { nick, primaryTag = 'UNKNOWN', stakes = [], initialNote } = validatedData;
    const userId = req.user.id;

    // Normalizar el nick (lowercase, sin espacios)
    const nickNormalized = nick.toLowerCase().replace(/\s+/g, '');

    // Verificar si ya existe para este usuario
    const existingPlayer = await prisma.player.findFirst({
      where: {
        nickNormalized,
        createdById: userId
      }
    });

    if (existingPlayer) {
      return res.status(400).json({ 
        error: 'Ya tienes un jugador con ese nick',
        player: existingPlayer 
      });
    }

    // Crear jugador con nota inicial si se proporciona
    const player = await prisma.player.create({
      data: {
        nick,
        nickNormalized,
        primaryTag,
        stakes,
        createdById: userId,
        ...(initialNote && {
          notes: {
            create: {
              content: initialNote,
              authorId: userId,
              visibility: 'PRIVATE'
            }
          }
        })
      },
      include: {
        notes: {
          where: { authorId: userId },
          orderBy: { createdAt: 'desc' },
          take: 1
        },
        _count: {
          select: { notes: true }
        }
      }
    });

    res.status(201).json({
      message: 'Jugador creado exitosamente',
      player
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error creating player:', error);
    res.status(500).json({ error: 'Error al crear jugador' });
  }
};

// Obtener mis jugadores
const getMyPlayers = async (req, res) => {
  try {
    const userId = req.user.id;
    const { 
      search, 
      tag, 
      stake,
      page = 1, 
      limit = 20,
      sortBy = 'lastSeenAt',
      order = 'desc'
    } = req.query;

    const where = {
      createdById: userId,
      ...(search && {
        OR: [
          { nick: { contains: search, mode: 'insensitive' } },
          { nickNormalized: { contains: search.toLowerCase() } }
        ]
      }),
      ...(tag && { primaryTag: tag }),
      ...(stake && { stakes: { has: stake } })
    };

    const [players, total] = await Promise.all([
      prisma.player.findMany({
        where,
        include: {
          _count: {
            select: { notes: true }
          },
          notes: {
            where: { authorId: userId },
            orderBy: { createdAt: 'desc' },
            take: 1
          }
        },
        orderBy: { [sortBy]: order },
        skip: (page - 1) * limit,
        take: parseInt(limit)
      }),
      prisma.player.count({ where })
    ]);

    res.json({
      players,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error fetching players:', error);
    res.status(500).json({ error: 'Error al obtener jugadores' });
  }
};

// Obtener jugador específico
const getPlayer = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const player = await prisma.player.findFirst({
      where: {
        id,
        createdById: userId
      },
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
          include: {
            author: {
              select: {
                id: true,
                username: true
              }
            },
            confirmations: {
              select: {
                confirmed: true,
                userId: true
              }
            }
          },
          orderBy: { createdAt: 'desc' }
        },
        _count: {
          select: { notes: true }
        }
      }
    });

    if (!player) {
      return res.status(404).json({ error: 'Jugador no encontrado' });
    }

    res.json(player);
  } catch (error) {
    console.error('Error fetching player:', error);
    res.status(500).json({ error: 'Error al obtener jugador' });
  }
};

// Actualizar jugador
const updatePlayer = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const validatedData = updatePlayerSchema.parse(req.body);

    // Verificar que el jugador pertenece al usuario
    const player = await prisma.player.findFirst({
      where: {
        id,
        createdById: userId
      }
    });

    if (!player) {
      return res.status(404).json({ error: 'Jugador no encontrado' });
    }

    // Actualizar
    const updatedPlayer = await prisma.player.update({
      where: { id },
      data: {
        ...validatedData,
        lastSeenAt: new Date()
      },
      include: {
        notes: {
          where: { authorId: userId },
          orderBy: { createdAt: 'desc' },
          take: 1
        },
        _count: {
          select: { notes: true }
        }
      }
    });

    res.json({
      message: 'Jugador actualizado',
      player: updatedPlayer
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error updating player:', error);
    res.status(500).json({ error: 'Error al actualizar jugador' });
  }
};

// Buscar jugador por nick (para autocomplete)
const searchPlayers = async (req, res) => {
  try {
    const { q } = req.query;
    const userId = req.user.id;

    if (!q || q.length < 2) {
      return res.json({ players: [] });
    }

    const players = await prisma.player.findMany({
      where: {
        createdById: userId,
        OR: [
          { nick: { contains: q, mode: 'insensitive' } },
          { nickNormalized: { contains: q.toLowerCase() } }
        ]
      },
      select: {
        id: true,
        nick: true,
        primaryTag: true
      },
      take: 10
    });

    res.json({ players });
  } catch (error) {
    console.error('Error searching players:', error);
    res.status(500).json({ error: 'Error al buscar jugadores' });
  }
};

// Eliminar jugador (soft delete - solo marca como inactivo)
const deletePlayer = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Verificar propiedad
    const player = await prisma.player.findFirst({
      where: {
        id,
        createdById: userId
      }
    });

    if (!player) {
      return res.status(404).json({ error: 'Jugador no encontrado' });
    }

    // En lugar de borrar, podríamos marcar como inactivo
    // Por ahora, borramos las notas privadas y el jugador
    await prisma.$transaction([
      // Borrar solo notas privadas del usuario
      prisma.note.deleteMany({
        where: {
          playerId: id,
          authorId: userId,
          visibility: 'PRIVATE'
        }
      }),
      // Borrar el jugador
      prisma.player.delete({
        where: { id }
      })
    ]);

    res.json({ message: 'Jugador eliminado' });
  } catch (error) {
    console.error('Error deleting player:', error);
    res.status(500).json({ error: 'Error al eliminar jugador' });
  }
};

module.exports = {
  createPlayer,
  getMyPlayers,
  getPlayer,
  updatePlayer,
  searchPlayers,
  deletePlayer
};