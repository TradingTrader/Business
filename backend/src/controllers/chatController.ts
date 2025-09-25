import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { Server } from 'socket.io';

const prisma = new PrismaClient();

export const getChatMessages = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { chatId } = req.params;
    const { page = 1, limit = 50 } = req.query;

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

    // Verificar que el usuario es participante del chat
    const participant = await prisma.chatParticipant.findFirst({
      where: {
        userId,
        chatId
      }
    });

    if (!participant) {
      return res.status(403).json({ message: 'No tienes acceso a este chat' });
    }

    const messages = await prisma.message.findMany({
      where: { chatId },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            avatar: true
          }
        },
        replyTo: {
          select: {
            id: true,
            content: true,
            author: {
              select: {
                name: true
              }
            }
          }
        }
      },
      skip,
      take: parseInt(limit as string),
      orderBy: { createdAt: 'desc' }
    });

    // Invertir para mostrar cronológicamente
    messages.reverse();

    res.json({
      messages,
      hasMore: messages.length === parseInt(limit as string)
    });

  } catch (error) {
    console.error('Error obteniendo mensajes:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const sendMessage = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { chatId, content, type = 'TEXT', replyToId, metadata } = req.body;

    // Verificar que el usuario es participante del chat
    const participant = await prisma.chatParticipant.findFirst({
      where: {
        userId,
        chatId
      }
    });

    if (!participant) {
      return res.status(403).json({ message: 'No tienes acceso a este chat' });
    }

    const message = await prisma.message.create({
      data: {
        content,
        type,
        chatId,
        authorId: userId,
        replyToId: replyToId || null,
        metadata: metadata || null
      },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            avatar: true
          }
        },
        replyTo: {
          select: {
            id: true,
            content: true,
            author: {
              select: {
                name: true
              }
            }
          }
        }
      }
    });

    // Emitir mensaje en tiempo real
    const io = req.app.get('io') as Server;
    io.to(`chat:${chatId}`).emit('message:new', { chatId, message });

    // Actualizar timestamp del chat
    await prisma.chat.update({
      where: { id: chatId },
      data: { updatedAt: new Date() }
    });

    // Crear notificaciones para otros participantes
    const otherParticipants = await prisma.chatParticipant.findMany({
      where: {
        chatId,
        userId: { not: userId }
      },
      include: {
        chat: {
          select: {
            name: true,
            project: {
              select: {
                title: true
              }
            }
          }
        }
      }
    });

    for (const participant of otherParticipants) {
      await prisma.notification.create({
        data: {
          userId: participant.userId,
          title: 'Nuevo mensaje',
          message: `${message.author.name} en ${participant.chat.name || participant.chat.project?.title}`,
          type: 'MESSAGE',
          entityId: chatId
        }
      });
    }

    res.status(201).json({
      message: 'Mensaje enviado',
      data: message
    });

  } catch (error) {
    console.error('Error enviando mensaje:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getUserChats = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;

    const chats = await prisma.chat.findMany({
      where: {
        participants: {
          some: {
            userId
          }
        },
        isActive: true
      },
      include: {
        project: {
          select: {
            id: true,
            title: true,
            status: true
          }
        },
        participants: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatar: true
              }
            }
          }
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            author: {
              select: {
                name: true
              }
            }
          }
        }
      },
      orderBy: { updatedAt: 'desc' }
    });

    const formattedChats = chats.map(chat => ({
      id: chat.id,
      name: chat.name || chat.project?.title || 'Chat Directo',
      type: chat.type,
      projectId: chat.project?.id,
      participants: chat.participants.map(p => p.user),
      lastMessage: chat.messages[0] || null,
      updatedAt: chat.updatedAt
    }));

    res.json({
      chats: formattedChats
    });

  } catch (error) {
    console.error('Error obteniendo chats:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const createDirectChat = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { participantId } = req.body;

    if (userId === participantId) {
      return res.status(400).json({ message: 'No puedes crear un chat contigo mismo' });
    }

    // Verificar que existe una conexión entre los usuarios
    const connection = await prisma.connection.findFirst({
      where: {
        OR: [
          { senderId: userId, receiverId: participantId },
          { senderId: participantId, receiverId: userId }
        ],
        status: 'ACCEPTED'
      }
    });

    if (!connection) {
      return res.status(403).json({ message: 'Debes estar conectado con este usuario para crear un chat' });
    }

    // Verificar si ya existe un chat directo entre estos usuarios
    const existingChat = await prisma.chat.findFirst({
      where: {
        type: 'DIRECT',
        AND: [
          {
            participants: {
              some: {
                userId
              }
            }
          },
          {
            participants: {
              some: {
                userId: participantId
              }
            }
          }
        ]
      }
    });

    if (existingChat) {
      return res.status(200).json({
        message: 'Chat ya existe',
        chat: { id: existingChat.id }
      });
    }

    // Crear nuevo chat directo
    const chat = await prisma.chat.create({
      data: {
        type: 'DIRECT',
        participants: {
          create: [
            { userId, role: 'member' },
            { userId: participantId, role: 'member' }
          ]
        }
      },
      include: {
        participants: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatar: true
              }
            }
          }
        }
      }
    });

    res.status(201).json({
      message: 'Chat creado exitosamente',
      chat
    });

  } catch (error) {
    console.error('Error creando chat directo:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};