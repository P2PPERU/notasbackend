// src/controllers/color.controller.js
const { PrismaClient } = require('@prisma/client');
const { z } = require('zod');
const prisma = new PrismaClient();

// Validation schemas
const addPlayerColorSchema = z.object({
  playerId: z.string(),
  color: z.enum(['RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE', 'PURPLE', 'PINK', 'GRAY', 'BLACK', 'WHITE']),
  label: z.string().optional(),
  scope: z.enum(['PERSONAL', 'GROUP']).optional(),
  priority: z.number().min(1).max(5).optional(),
  stake: z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000']).optional(),
  groupId: z.string().optional()
});

const createTemplateSchema = z.object({
  name: z.string().min(1).max(50),
  description: z.string().optional(),
  colors: z.array(z.object({
    color: z.enum(['RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE', 'PURPLE', 'PINK', 'GRAY', 'BLACK', 'WHITE']),
    label: z.string(),
    meaning: z.string()
  })),
  scope: z.enum(['PERSONAL', 'GROUP']).optional(),
  groupId: z.string().optional()
});

// Colores predeterminados del sistema
const DEFAULT_COLORS = [
  { color: 'RED', label: 'Peligroso', meaning: 'Shark/Jugador fuerte' },
  { color: 'ORANGE', label: 'Agresivo', meaning: 'Jugador muy agresivo' },
  { color: 'YELLOW', label: 'Cuidado', meaning: 'Bluffea mucho' },
  { color: 'GREEN', label: 'Profitable', meaning: 'Fish/Jugador débil' },
  { color: 'BLUE', label: 'Tight', meaning: 'Nit/Muy conservador' },
  { color: 'PURPLE', label: 'Station', meaning: 'Calling station' },
  { color: 'PINK', label: 'Maniac', meaning: 'Jugador errático' },
  { color: 'GRAY', label: 'Neutral', meaning: 'Sin clasificar' }
];

// Agregar color a jugador
const addPlayerColor = async (req, res) => {
  try {
    const validatedData = addPlayerColorSchema.parse(req.body);
    const { playerId, color, label, scope = 'PERSONAL', priority = 1, stake, groupId } = validatedData;
    const userId = req.user.id;

    // Verificar que el jugador existe y pertenece al usuario
    const player = await prisma.player.findFirst({
      where: {
        id: playerId,
        createdById: userId
      }
    });

    if (!player) {
      return res.status(404).json({ error: 'Jugador no encontrado' });
    }

    // Si es scope GROUP, verificar membresía
    if (scope === 'GROUP' && groupId) {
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

    // Crear o actualizar color
    const playerColor = await prisma.playerColor.upsert({
      where: {
        playerId_authorId_stake: {
          playerId,
          authorId: userId,
          stake: stake || null
        }
      },
      update: {
        color,
        label,
        priority,
        scope,
        ...(groupId && { groupId })
      },
      create: {
        color,
        label,
        scope,
        priority,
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
        }
      }
    });

    res.json({
      message: 'Color asignado correctamente',
      playerColor
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error adding player color:', error);
    res.status(500).json({ error: 'Error al asignar color' });
  }
};

// Obtener colores de jugadores
const getPlayerColors = async (req, res) => {
  try {
    const userId = req.user.id;
    const { groupId, stake } = req.query;

    const where = {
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
      ],
      ...(groupId && { groupId }),
      ...(stake && { stake })
    };

    const playerColors = await prisma.playerColor.findMany({
      where,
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
      },
      orderBy: [
        { priority: 'desc' },
        { createdAt: 'desc' }
      ]
    });

    res.json({ playerColors });
  } catch (error) {
    console.error('Error fetching player colors:', error);
    res.status(500).json({ error: 'Error al obtener colores' });
  }
};

// Crear plantilla de colores
const createColorTemplate = async (req, res) => {
  try {
    const validatedData = createTemplateSchema.parse(req.body);
    const { name, description, colors, scope = 'PERSONAL', groupId } = validatedData;
    const userId = req.user.id;

    const template = await prisma.colorTemplate.create({
      data: {
        name,
        description,
        colors,
        scope,
        authorId: userId,
        ...(groupId && { groupId })
      },
      include: {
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

    res.status(201).json({
      message: 'Plantilla creada correctamente',
      template
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error creating color template:', error);
    res.status(500).json({ error: 'Error al crear plantilla' });
  }
};

// Obtener plantillas de colores
const getColorTemplates = async (req, res) => {
  try {
    const userId = req.user.id;

    // Obtener plantillas propias y de grupos
    const templates = await prisma.colorTemplate.findMany({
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
      include: {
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
      },
      orderBy: { createdAt: 'desc' }
    });

    // Agregar plantilla predeterminada del sistema
    const defaultTemplate = {
      id: 'system-default',
      name: 'Colores del Sistema',
      description: 'Colores predeterminados de WPT Notes',
      colors: DEFAULT_COLORS,
      isDefault: true,
      scope: 'PERSONAL',
      createdAt: new Date(),
      author: { id: 'system', username: 'Sistema' }
    };

    res.json({
      templates: [defaultTemplate, ...templates]
    });
  } catch (error) {
    console.error('Error fetching color templates:', error);
    res.status(500).json({ error: 'Error al obtener plantillas' });
  }
};

// Aplicar plantilla a jugadores
const applyTemplateToPlayers = async (req, res) => {
  try {
    const { templateId } = req.params;
    const { playerIds, groupId } = req.body;
    const userId = req.user.id;

    let template;
    
    if (templateId === 'system-default') {
      template = {
        colors: DEFAULT_COLORS
      };
    } else {
      template = await prisma.colorTemplate.findFirst({
        where: {
          id: templateId,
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
        }
      });

      if (!template) {
        return res.status(404).json({ error: 'Plantilla no encontrada' });
      }
    }

    const results = [];
    
    // Aplicar colores de la plantilla a los jugadores seleccionados
    for (const playerId of playerIds) {
      for (const colorConfig of template.colors) {
        const playerColor = await prisma.playerColor.upsert({
          where: {
            playerId_authorId_stake: {
              playerId,
              authorId: userId,
              stake: null
            }
          },
          update: {
            color: colorConfig.color,
            label: colorConfig.label
          },
          create: {
            color: colorConfig.color,
            label: colorConfig.label,
            playerId,
            authorId: userId,
            scope: groupId ? 'GROUP' : 'PERSONAL',
            ...(groupId && { groupId })
          }
        });
        
        results.push(playerColor);
      }
    }

    res.json({
      message: `Plantilla aplicada a ${playerIds.length} jugadores`,
      applied: results.length
    });
  } catch (error) {
    console.error('Error applying template:', error);
    res.status(500).json({ error: 'Error al aplicar plantilla' });
  }
};

// Eliminar color de jugador
const removePlayerColor = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const playerColor = await prisma.playerColor.findFirst({
      where: {
        id,
        authorId: userId
      }
    });

    if (!playerColor) {
      return res.status(404).json({ error: 'Color no encontrado' });
    }

    await prisma.playerColor.delete({
      where: { id }
    });

    res.json({ message: 'Color eliminado' });
  } catch (error) {
    console.error('Error removing player color:', error);
    res.status(500).json({ error: 'Error al eliminar color' });
  }
};

module.exports = {
  addPlayerColor,
  getPlayerColors,
  createColorTemplate,
  getColorTemplates,
  applyTemplateToPlayers,
  removePlayerColor,
  DEFAULT_COLORS
};