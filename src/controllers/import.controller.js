// src/controllers/import.controller.js
const { PrismaClient } = require('@prisma/client');
const multer = require('multer');
const XLSX = require('xlsx');
const { z } = require('zod');
const prisma = new PrismaClient();

// Configurar multer para archivos Excel
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB max
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /xlsx|xls|csv/;
    const extname = allowedTypes.test(file.originalname.toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype) || file.mimetype === 'application/vnd.ms-excel';

    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error('Solo se permiten archivos Excel (.xlsx, .xls) o CSV'));
    }
  }
}).single('file');

// Schema para validar import
const bulkImportSchema = z.object({
  nicks: z.array(z.string().min(1).max(50)),
  stake: z.enum(['NL2', 'NL5', 'NL10', 'NL25', 'NL50', 'NL100', 'NL200', 'NL500', 'NL1000']).optional(),
  source: z.string().optional(), // 'manual', 'excel', 'paste'
  defaultTag: z.enum(['FISH', 'REG', 'SHARK', 'NIT', 'LAG', 'TAG', 'MANIAC', 'STATION', 'UNKNOWN']).optional(),
  createMissing: z.boolean().optional()
});

// Procesar import de texto (nicks separados por espacios/comas/saltos)
const processTextImport = async (req, res) => {
  try {
    const { text, stake, defaultTag = 'UNKNOWN', createMissing = false } = req.body;
    const userId = req.user.id;

    if (!text || text.trim().length === 0) {
      return res.status(400).json({ error: 'No se proporcionó texto para importar' });
    }

    // Extraer nicks del texto (separados por espacios, comas, saltos de línea)
    const rawNicks = text
      .split(/[\s,\n\r\t]+/)
      .map(nick => nick.trim())
      .filter(nick => nick.length > 0 && nick.length <= 50)
      .filter((nick, index, arr) => arr.indexOf(nick) === index); // Remover duplicados

    const validatedData = bulkImportSchema.parse({
      nicks: rawNicks,
      stake,
      source: 'paste',
      defaultTag,
      createMissing
    });

    const result = await processBulkImport(validatedData, userId);
    
    res.json({
      message: `Procesados ${rawNicks.length} nicks`,
      ...result
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.errors });
    }
    console.error('Error processing text import:', error);
    res.status(500).json({ error: 'Error al procesar importación' });
  }
};

// Procesar import desde Excel
const processExcelImport = async (req, res) => {
  try {
    const userId = req.user.id;

    if (!req.file) {
      return res.status(400).json({ error: 'No se proporcionó archivo' });
    }

    // Leer archivo Excel
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    
    // Convertir a JSON
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1 });
    
    if (data.length === 0) {
      return res.status(400).json({ error: 'El archivo está vacío' });
    }

    // Extraer nicks de la primera columna o buscar columna "nick"/"player"/"name"
    let nickColumn = 0;
    const headers = data[0];
    
    if (Array.isArray(headers)) {
      const nickColumnIndex = headers.findIndex(header => 
        typeof header === 'string' && 
        /^(nick|player|name|usuario|jugador)$/i.test(header.toLowerCase())
      );
      if (nickColumnIndex !== -1) {
        nickColumn = nickColumnIndex;
      }
    }

    // Extraer nicks (omitir primera fila si parece header)
    const startRow = Array.isArray(headers) && 
      headers.some(h => typeof h === 'string' && /^(nick|player|name)$/i.test(h)) ? 1 : 0;
    
    const extractedNicks = [];
    for (let i = startRow; i < data.length; i++) {
      const row = data[i];
      if (row && row[nickColumn]) {
        const nick = String(row[nickColumn]).trim();
        if (nick.length > 0 && nick.length <= 50) {
          extractedNicks.push(nick);
        }
      }
    }

    // Remover duplicados
    const uniqueNicks = [...new Set(extractedNicks)];

    if (uniqueNicks.length === 0) {
      return res.status(400).json({ error: 'No se encontraron nicks válidos en el archivo' });
    }

    const { stake, defaultTag = 'UNKNOWN', createMissing = false } = req.body;

    const validatedData = bulkImportSchema.parse({
      nicks: uniqueNicks,
      stake,
      source: 'excel',
      defaultTag,
      createMissing
    });

    const result = await processBulkImport(validatedData, userId);
    
    res.json({
      message: `Procesados ${uniqueNicks.length} nicks desde Excel`,
      fileName: req.file.originalname,
      ...result
    });

  } catch (error) {
    console.error('Error processing Excel import:', error);
    res.status(500).json({ error: 'Error al procesar archivo Excel' });
  }
};

// Función común para procesar import masivo
const processBulkImport = async (data, userId) => {
  const { nicks, stake, defaultTag, createMissing } = data;
  
  const results = {
    existing: [],      // Jugadores que ya existen con notas
    new: [],          // Jugadores nuevos creados
    suggested: [],    // Jugadores que no existen (para crear manualmente)
    errors: []        // Errores durante el proceso
  };

  for (const nick of nicks) {
    try {
      const nickNormalized = nick.toLowerCase().replace(/\s+/g, '');
      
      // Buscar jugador existente
      const existingPlayer = await prisma.player.findFirst({
        where: {
          OR: [
            { nick: nick },
            { nickNormalized: nickNormalized }
          ],
          createdById: userId
        },
        include: {
          notes: {
            where: { authorId: userId },
            orderBy: { createdAt: 'desc' },
            take: 3
          },
          colors: {
            where: { authorId: userId },
            take: 1
          },
          _count: {
            select: { notes: true }
          }
        }
      });

      if (existingPlayer) {
        // Actualizar lastSeenAt si se especifica stake
        if (stake && !existingPlayer.stakes.includes(stake)) {
          await prisma.player.update({
            where: { id: existingPlayer.id },
            data: {
              stakes: [...existingPlayer.stakes, stake],
              lastSeenAt: new Date()
            }
          });
          existingPlayer.stakes.push(stake);
        }

        results.existing.push({
          ...existingPlayer,
          status: 'existing',
          hasNotes: existingPlayer._count.notes > 0,
          hasColors: existingPlayer.colors.length > 0
        });
      } else {
        // Jugador no existe
        if (createMissing) {
          // Crear nuevo jugador
          const newPlayer = await prisma.player.create({
            data: {
              nick,
              nickNormalized,
              primaryTag: defaultTag,
              stakes: stake ? [stake] : [],
              createdById: userId
            },
            include: {
              _count: {
                select: { notes: true }
              }
            }
          });

          results.new.push({
            ...newPlayer,
            status: 'created'
          });
        } else {
          // Sugerir para crear manualmente
          results.suggested.push({
            nick,
            nickNormalized,
            primaryTag: defaultTag,
            stakes: stake ? [stake] : [],
            status: 'suggested'
          });
        }
      }
    } catch (error) {
      console.error(`Error processing nick ${nick}:`, error);
      results.errors.push({
        nick,
        error: error.message
      });
    }
  }

  return results;
};

// Crear jugadores sugeridos
const createSuggestedPlayers = async (req, res) => {
  try {
    const { players } = req.body; // Array de jugadores sugeridos
    const userId = req.user.id;

    if (!Array.isArray(players) || players.length === 0) {
      return res.status(400).json({ error: 'No se proporcionaron jugadores para crear' });
    }

    const created = [];
    const errors = [];

    for (const playerData of players) {
      try {
        const { nick, primaryTag = 'UNKNOWN', stakes = [], initialNote } = playerData;
        const nickNormalized = nick.toLowerCase().replace(/\s+/g, '');

        // Verificar que no exista ya
        const existing = await prisma.player.findFirst({
          where: {
            nickNormalized,
            createdById: userId
          }
        });

        if (existing) {
          errors.push({
            nick,
            error: 'Ya existe un jugador con este nick'
          });
          continue;
        }

        // Crear jugador
        const newPlayer = await prisma.player.create({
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
              take: 1
            },
            _count: {
              select: { notes: true }
            }
          }
        });

        created.push(newPlayer);
      } catch (error) {
        console.error(`Error creating player ${playerData.nick}:`, error);
        errors.push({
          nick: playerData.nick,
          error: error.message
        });
      }
    }

    res.json({
      message: `Creados ${created.length} jugadores`,
      created,
      errors
    });

  } catch (error) {
    console.error('Error creating suggested players:', error);
    res.status(500).json({ error: 'Error al crear jugadores' });
  }
};

// Obtener estadísticas de import
const getImportStats = async (req, res) => {
  try {
    const userId = req.user.id;
    
    const stats = {
      totalPlayers: await prisma.player.count({
        where: { createdById: userId }
      }),
      playersWithNotes: await prisma.player.count({
        where: {
          createdById: userId,
          notes: {
            some: { authorId: userId }
          }
        }
      }),
      playersWithColors: await prisma.player.count({
        where: {
          createdById: userId,
          colors: {
            some: { authorId: userId }
          }
        }
      }),
      recentImports: await prisma.player.count({
        where: {
          createdById: userId,
          createdAt: {
            gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) // Últimos 7 días
          }
        }
      })
    };

    res.json(stats);
  } catch (error) {
    console.error('Error fetching import stats:', error);
    res.status(500).json({ error: 'Error al obtener estadísticas' });
  }
};

module.exports = {
  upload,
  processTextImport,
  processExcelImport,
  createSuggestedPlayers,
  getImportStats
};