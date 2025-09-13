// src/controllers/note.controller.js
const { PrismaClient } = require('@prisma/client');
const { z } = require('zod');
const prisma = new PrismaClient();

// Validation schemas
const createNoteSchema = z.object({
  playerId: z.string(),
  content: z.string().min(1).max(5000),
  visibility: z.enum(['PRIVATE', 'GROUP', 'PUBLIC']).optional(),
  groupId: z.string().optional(),
  confidence: z.number().min(1).max(5).optional(),
  stake: z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000']).optional()
});

const updateNoteSchema = z.object({
  content: z.string().min(1).max(5000).optional(),
  visibility: z.enum(['PRIVATE', 'GROUP', 'PUBLIC']).optional(),
  confidence: z.number().min(1).max(5).optional(),
  stake: z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000']).optional()
});

// Crear nota
const createNote = async (req, res) => {
  try {
    const validatedData = createNoteSchema.parse(req.body);
    const { playerId, content, visibility = 'PRIVATE', groupId, confidence = 3, stake } = validatedData;
    const userId = req.user.id;

    // Verificar que el jugador existe
    const player = await prisma.player.findUnique({
      where: { id: playerId }
    });

    if (!player) {
      return res.status(404).json({ error: 'Jugador no encontrado' });
    }

    // Si es nota de grupo, verificar membresía
    if (visibility === 'GROUP' && groupId) {
      const membership = await prisma.groupMember.findFirst({
        where: {
          groupId,
          userId
        }
      });

      if (!membership) {
        return res.status(403).json({ error: 'No eres miembro de este grupo' });
      }
    }

    // Crear la nota
    const note = await prisma.note.create({
      data: {
        content,
        visibility,
        confidence,
        stake,
        playerId,
        authorId: userId,
        ...(groupId && { groupId })
      },
      include: {
        player: {
          select: {
            id: true,
            nick: true,
            primaryTag: true
          }
        },
        author: {
          select: {
            id: true,
            username: true
          }
        },
        group: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });

    // Actualizar lastSeenAt del jugador
    await prisma.player.update({
      where: { id: playerId },
      data: { lastSeenAt: new Date() }
    });

    // Emitir evento si es nota de grupo (para real-time)
    if (visibility === 'GROUP' && groupId) {
      const io = req.app.get('io');
      if (io) {
        io.to(`group:${groupId}`).emit('new_note', {
          note,
          player: player.nick,
          author: req.user.username
        });
      }
    }

    res.status(201).json({
      message: 'Nota creada exitosamente',
      note
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error creating note:', error);
    res.status(500).json({ error: 'Error al crear nota' });
  }
};

// Obtener notas de un jugador
const getPlayerNotes = async (req, res) => {
  try {
    const { playerId } = req.params;
    const userId = req.user.id;
    const { page = 1, limit = 20 } = req.query;

    // Verificar que el jugador existe
    const player = await prisma.player.findUnique({
      where: { id: playerId },
      select: {
        id: true,
        nick: true,
        primaryTag: true,
        stakes: true
      }
    });

    if (!player) {
      return res.status(404).json({ error: 'Jugador no encontrado' });
    }

    // Obtener notas que el usuario puede ver
    const where = {
      playerId,
      OR: [
        { authorId: userId }, // Sus propias notas
        { visibility: 'PUBLIC' }, // Notas públicas
        { // Notas de grupos donde es miembro
          visibility: 'GROUP',
          group: {
            members: {
              some: { userId }
            }
          }
        }
      ]
    };

    const [notes, total] = await Promise.all([
      prisma.note.findMany({
        where,
        include: {
          author: {
            select: {
              id: true,
              username: true,
              reputation: {
                select: {
                  level: true,
                  accuracyScore: true
                }
              }
            }
          },
          group: {
            select: {
              id: true,
              name: true
            }
          },
          confirmations: {
            select: {
              confirmed: true,
              userId: true
            }
          },
          _count: {
            select: {
              confirmations: true
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: parseInt(limit)
      }),
      prisma.note.count({ where })
    ]);

    // Agregar si el usuario actual confirmó cada nota
    const notesWithUserConfirmation = notes.map(note => ({
      ...note,
      userConfirmed: note.confirmations.some(c => c.userId === userId && c.confirmed),
      confirmationCount: note.confirmations.filter(c => c.confirmed).length
    }));

    res.json({
      player,
      notes: notesWithUserConfirmation,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error fetching player notes:', error);
    res.status(500).json({ error: 'Error al obtener notas' });
  }
};

// Actualizar nota
const updateNote = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const validatedData = updateNoteSchema.parse(req.body);

    // Verificar que la nota existe y pertenece al usuario
    const note = await prisma.note.findFirst({
      where: {
        id,
        authorId: userId
      }
    });

    if (!note) {
      return res.status(404).json({ error: 'Nota no encontrada o no tienes permisos' });
    }

    // Actualizar la nota
    const updatedNote = await prisma.note.update({
      where: { id },
      data: validatedData,
      include: {
        player: {
          select: {
            id: true,
            nick: true,
            primaryTag: true
          }
        },
        author: {
          select: {
            id: true,
            username: true
          }
        },
        group: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });

    res.json({
      message: 'Nota actualizada',
      note: updatedNote
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error updating note:', error);
    res.status(500).json({ error: 'Error al actualizar nota' });
  }
};

// Eliminar nota
const deleteNote = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Verificar que la nota existe y pertenece al usuario
    const note = await prisma.note.findFirst({
      where: {
        id,
        authorId: userId
      }
    });

    if (!note) {
      return res.status(404).json({ error: 'Nota no encontrada o no tienes permisos' });
    }

    // Eliminar la nota
    await prisma.note.delete({
      where: { id }
    });

    res.json({ message: 'Nota eliminada' });
  } catch (error) {
    console.error('Error deleting note:', error);
    res.status(500).json({ error: 'Error al eliminar nota' });
  }
};

// Confirmar/desconfirmar una nota (para validación grupal)
const toggleNoteConfirmation = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { confirmed = true } = req.body;

    // Verificar que la nota existe
    const note = await prisma.note.findUnique({
      where: { id },
      include: {
        group: {
          select: {
            id: true,
            members: {
              where: { userId }
            }
          }
        }
      }
    });

    if (!note) {
      return res.status(404).json({ error: 'Nota no encontrada' });
    }

    // Verificar permisos (debe ser pública o de un grupo del que es miembro)
    const canConfirm = note.visibility === 'PUBLIC' || 
                      (note.visibility === 'GROUP' && note.group?.members.length > 0);

    if (!canConfirm) {
      return res.status(403).json({ error: 'No tienes permisos para confirmar esta nota' });
    }

    // No puede confirmar su propia nota
    if (note.authorId === userId) {
      return res.status(400).json({ error: 'No puedes confirmar tu propia nota' });
    }

    // Crear o actualizar confirmación
    const confirmation = await prisma.noteConfirmation.upsert({
      where: {
        noteId_userId: {
          noteId: id,
          userId
        }
      },
      update: { confirmed },
      create: {
        noteId: id,
        userId,
        confirmed
      }
    });

    // Actualizar reputación del autor si es confirmación positiva
    if (confirmed) {
      await prisma.reputation.update({
        where: { userId: note.authorId },
        data: {
          notesConfirmed: { increment: 1 },
          points: { increment: 5 }
        }
      });
    }

    res.json({
      message: confirmed ? 'Nota confirmada' : 'Confirmación retirada',
      confirmation
    });
  } catch (error) {
    console.error('Error toggling confirmation:', error);
    res.status(500).json({ error: 'Error al procesar confirmación' });
  }
};

// Obtener mis notas recientes
const getMyRecentNotes = async (req, res) => {
  try {
    const userId = req.user.id;
    const { limit = 10 } = req.query;

    const notes = await prisma.note.findMany({
      where: { authorId: userId },
      include: {
        player: {
          select: {
            id: true,
            nick: true,
            primaryTag: true
          }
        },
        group: {
          select: {
            id: true,
            name: true
          }
        },
        _count: {
          select: {
            confirmations: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: parseInt(limit)
    });

    res.json({ notes });
  } catch (error) {
    console.error('Error fetching recent notes:', error);
    res.status(500).json({ error: 'Error al obtener notas recientes' });
  }
};

module.exports = {
  createNote,
  getPlayerNotes,
  updateNote,
  deleteNote,
  toggleNoteConfirmation,
  getMyRecentNotes
};