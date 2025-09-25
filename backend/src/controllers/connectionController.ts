import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export const sendConnectionRequest = async (req: Request, res: Response) => {
  try {
    const senderId = (req as any).userId;
    const { receiverId, message } = req.body;

    // Verificar que no sea el mismo usuario
    if (senderId === receiverId) {
      return res.status(400).json({ message: 'No puedes conectarte contigo mismo' });
    }

    // Verificar que el receptor existe
    const receiver = await prisma.user.findUnique({
      where: { id: receiverId }
    });

    if (!receiver) {
      return res.status(404).json({ message: 'Usuario no encontrado' });
    }

    // Verificar que no existe una conexión previa
    const existingConnection = await prisma.connection.findFirst({
      where: {
        OR: [
          { senderId, receiverId },
          { senderId: receiverId, receiverId: senderId }
        ]
      }
    });

    if (existingConnection) {
      return res.status(400).json({ message: 'Ya existe una solicitud de conexión' });
    }

    // Crear nueva solicitud
    const connection = await prisma.connection.create({
      data: {
        senderId,
        receiverId,
        message: message || '',
        status: 'PENDING'
      },
      include: {
        sender: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true
          }
        },
        receiver: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true
          }
        }
      }
    });

    res.status(201).json({
      message: 'Solicitud de conexión enviada',
      connection
    });

  } catch (error) {
    console.error('Error enviando solicitud:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const respondToConnection = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { connectionId, status } = req.body; // 'ACCEPTED' o 'REJECTED'

    if (!['ACCEPTED', 'REJECTED'].includes(status)) {
      return res.status(400).json({ message: 'Estado inválido' });
    }

    // Buscar y actualizar la conexión
    const connection = await prisma.connection.findFirst({
      where: {
        id: connectionId,
        receiverId: userId,
        status: 'PENDING'
      }
    });

    if (!connection) {
      return res.status(404).json({ message: 'Solicitud no encontrada' });
    }

    const updatedConnection = await prisma.connection.update({
      where: { id: connectionId },
      data: { status },
      include: {
        sender: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true
          }
        },
        receiver: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true
          }
        }
      }
    });

    res.json({
      message: status === 'ACCEPTED' ? 'Conexión aceptada' : 'Conexión rechazada',
      connection: updatedConnection
    });

  } catch (error) {
    console.error('Error respondiendo solicitud:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getMyConnections = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { status = 'ACCEPTED' } = req.query;

    const connections = await prisma.connection.findMany({
      where: {
        OR: [
          { senderId: userId },
          { receiverId: userId }
        ],
        status: status as any
      },
      include: {
        sender: {
          select: {
            id: true,
            name: true,
            company: true,
            sector: true,
            avatar: true
          }
        },
        receiver: {
          select: {
            id: true,
            name: true,
            company: true,
            sector: true,
            avatar: true
          }
        }
      },
      orderBy: { updatedAt: 'desc' }
    });

    // Formatear conexiones para mostrar siempre al "otro" usuario
    const formattedConnections = connections.map(conn => ({
      id: conn.id,
      status: conn.status,
      message: conn.message,
      createdAt: conn.createdAt,
      updatedAt: conn.updatedAt,
      otherUser: conn.senderId === userId ? conn.receiver : conn.sender,
      isInitiatedByMe: conn.senderId === userId
    }));

    res.json({
      connections: formattedConnections,
      total: formattedConnections.length
    });

  } catch (error) {
    console.error('Error obteniendo conexiones:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getPendingRequests = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;

    const pendingRequests = await prisma.connection.findMany({
      where: {
        receiverId: userId,
        status: 'PENDING'
      },
      include: {
        sender: {
          select: {
            id: true,
            name: true,
            company: true,
            sector: true,
            description: true,
            avatar: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json({
      requests: pendingRequests,
      total: pendingRequests.length
    });

  } catch (error) {
    console.error('Error obteniendo solicitudes pendientes:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};