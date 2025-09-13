// src/controllers/group.controller.js
const { PrismaClient } = require('@prisma/client');
const { z } = require('zod');
const prisma = new PrismaClient();

// Validation schemas
const createGroupSchema = z.object({
  name: z.string().min(3).max(50),
  description: z.string().optional(),
  isPrivate: z.boolean().optional(),
  minStake: z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000']).optional(),
  maxMembers: z.number().min(2).max(50).optional()
});

// Crear grupo
const createGroup = async (req, res) => {
  try {
    const validatedData = createGroupSchema.parse(req.body);
    const userId = req.user.id;
    
    // Verificar plan del usuario (TEAM o PRO pueden crear grupos)
    if (!['TEAM', 'PRO', 'FREE_TRIAL'].includes(req.user.plan)) {
      return res.status(403).json({ 
        error: 'Necesitas plan TEAM o PRO para crear grupos' 
      });
    }

    // Generar código de invitación único
    const inviteCode = Math.random().toString(36).substring(2, 10).toUpperCase();

    const group = await prisma.group.create({
      data: {
        ...validatedData,
        ownerId: userId,
        inviteCode,
        maxMembers: validatedData.maxMembers || 10,
        members: {
          create: {
            userId,
            role: 'OWNER'
          }
        }
      },
      include: {
        owner: {
          select: {
            id: true,
            username: true
          }
        },
        _count: {
          select: {
            members: true,
            notes: true
          }
        }
      }
    });

    res.status(201).json({
      message: 'Grupo creado exitosamente',
      group
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error creating group:', error);
    res.status(500).json({ error: 'Error al crear grupo' });
  }
};

// Unirse a grupo con código de invitación
const joinGroup = async (req, res) => {
  try {
    const { inviteCode } = req.body;
    const userId = req.user.id;

    if (!inviteCode) {
      return res.status(400).json({ error: 'Código de invitación requerido' });
    }

    // Buscar grupo por código
    const group = await prisma.group.findUnique({
      where: { inviteCode: inviteCode.toUpperCase() },
      include: {
        members: true,
        _count: {
          select: { members: true }
        }
      }
    });

    if (!group) {
      return res.status(404).json({ error: 'Código de invitación inválido' });
    }

    // Verificar si ya es miembro
    const existingMember = group.members.find(m => m.userId === userId);
    if (existingMember) {
      return res.status(400).json({ error: 'Ya eres miembro de este grupo' });
    }

    // Verificar límite de miembros
    if (group._count.members >= group.maxMembers) {
      return res.status(400).json({ error: 'El grupo está lleno' });
    }

    // Agregar miembro
    const membership = await prisma.groupMember.create({
      data: {
        userId,
        groupId: group.id,
        role: 'MEMBER'
      },
      include: {
        group: {
          include: {
            owner: {
              select: {
                id: true,
                username: true
              }
            },
            _count: {
              select: {
                members: true,
                notes: true
              }
            }
          }
        }
      }
    });

    // Notificar a otros miembros vía Socket.io
    const io = req.app.get('io');
    if (io) {
      io.to(`group:${group.id}`).emit('member_joined', {
        groupId: group.id,
        username: req.user.username,
        userId
      });
    }

    res.json({
      message: 'Te has unido al grupo exitosamente',
      group: membership.group
    });
  } catch (error) {
    console.error('Error joining group:', error);
    res.status(500).json({ error: 'Error al unirse al grupo' });
  }
};

// Obtener mis grupos
const getMyGroups = async (req, res) => {
  try {
    const userId = req.user.id;

    const memberships = await prisma.groupMember.findMany({
      where: { userId },
      include: {
        group: {
          include: {
            owner: {
              select: {
                id: true,
                username: true
              }
            },
            _count: {
              select: {
                members: true,
                notes: true
              }
            }
          }
        }
      }
    });

    const groups = memberships.map(m => ({
      ...m.group,
      myRole: m.role,
      joinedAt: m.joinedAt
    }));

    res.json({ groups });
  } catch (error) {
    console.error('Error fetching groups:', error);
    res.status(500).json({ error: 'Error al obtener grupos' });
  }
};

// Obtener detalle de grupo
const getGroup = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // Verificar membresía
    const membership = await prisma.groupMember.findFirst({
      where: {
        groupId: id,
        userId
      }
    });

    if (!membership) {
      return res.status(403).json({ error: 'No eres miembro de este grupo' });
    }

    const group = await prisma.group.findUnique({
      where: { id },
      include: {
        owner: {
          select: {
            id: true,
            username: true
          }
        },
        members: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                reputation: {
                  select: {
                    level: true,
                    notesCreated: true
                  }
                }
              }
            }
          }
        },
        notes: {
          orderBy: { createdAt: 'desc' },
          take: 10,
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
            }
          }
        },
        _count: {
          select: {
            members: true,
            notes: true
          }
        }
      }
    });

    res.json({
      group,
      myRole: membership.role
    });
  } catch (error) {
    console.error('Error fetching group:', error);
    res.status(500).json({ error: 'Error al obtener grupo' });
  }
};

// Obtener notas compartidas del grupo
const getGroupNotes = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { page = 1, limit = 20 } = req.query;

    // Verificar membresía
    const membership = await prisma.groupMember.findFirst({
      where: {
        groupId: id,
        userId
      }
    });

    if (!membership) {
      return res.status(403).json({ error: 'No eres miembro de este grupo' });
    }

    const [notes, total] = await Promise.all([
      prisma.note.findMany({
        where: {
          groupId: id,
          visibility: { in: ['GROUP', 'PUBLIC'] }
        },
        include: {
          player: {
            select: {
              id: true,
              nick: true,
              primaryTag: true,
              stakes: true
            }
          },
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
          confirmations: {
            select: {
              confirmed: true,
              userId: true
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: parseInt(limit)
      }),
      prisma.note.count({
        where: {
          groupId: id,
          visibility: { in: ['GROUP', 'PUBLIC'] }
        }
      })
    ]);

    res.json({
      notes,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error fetching group notes:', error);
    res.status(500).json({ error: 'Error al obtener notas del grupo' });
  }
};

// Salir de un grupo
const leaveGroup = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const membership = await prisma.groupMember.findFirst({
      where: {
        groupId: id,
        userId
      }
    });

    if (!membership) {
      return res.status(404).json({ error: 'No eres miembro de este grupo' });
    }

    // No permitir que el owner salga sin transferir ownership
    if (membership.role === 'OWNER') {
      const otherMembers = await prisma.groupMember.count({
        where: {
          groupId: id,
          userId: { not: userId }
        }
      });

      if (otherMembers > 0) {
        return res.status(400).json({ 
          error: 'Debes transferir la propiedad del grupo antes de salir' 
        });
      }
    }

    // Eliminar membresía
    await prisma.groupMember.delete({
      where: { id: membership.id }
    });

    // Si era el último miembro, eliminar el grupo
    const remainingMembers = await prisma.groupMember.count({
      where: { groupId: id }
    });

    if (remainingMembers === 0) {
      await prisma.group.delete({
        where: { id }
      });
    }

    res.json({ message: 'Has salido del grupo' });
  } catch (error) {
    console.error('Error leaving group:', error);
    res.status(500).json({ error: 'Error al salir del grupo' });
  }
};

module.exports = {
  createGroup,
  joinGroup,
  getMyGroups,
  getGroup,
  getGroupNotes,
  leaveGroup
};