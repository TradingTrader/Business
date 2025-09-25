import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export const createProject = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { 
      title, 
      description, 
      category, 
      budget, 
      expectedRevenue, 
      startDate, 
      endDate, 
      tags, 
      requirements, 
      maxMembers,
      equity 
    } = req.body;

    const project = await prisma.project.create({
      data: {
        title,
        description,
        category,
        budget: budget ? parseFloat(budget) : null,
        expectedRevenue: expectedRevenue ? parseFloat(expectedRevenue) : null,
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
        tags: tags || [],
        requirements: requirements || {},
        maxMembers: maxMembers || 10,
        equity: equity || {},
        creatorId: userId,
        status: 'RECRUITING'
      },
      include: {
        creator: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true,
            trustScore: true
          }
        }
      }
    });

    // Agregar al creador como miembro automáticamente
    await prisma.projectMember.create({
      data: {
        userId,
        projectId: project.id,
        role: 'CREATOR',
        status: 'ACTIVE',
        equityShare: equity[userId] || 0
      }
    });

    // Crear chat del proyecto
    const chat = await prisma.chat.create({
      data: {
        name: `Chat: ${title}`,
        type: 'PROJECT',
        projectId: project.id
      }
    });

    // Agregar creador al chat
    await prisma.chatParticipant.create({
      data: {
        userId,
        chatId: chat.id,
        role: 'admin'
      }
    });

    res.status(201).json({
      message: 'Proyecto creado exitosamente',
      project,
      chatId: chat.id
    });

  } catch (error) {
    console.error('Error creando proyecto:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getAllProjects = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { 
      page = 1, 
      limit = 12, 
      category, 
      status, 
      search,
      minBudget,
      maxBudget
    } = req.query;

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

    const where: any = {
      isPublic: true,
      status: {
        in: ['PLANNING', 'RECRUITING', 'IN_PROGRESS']
      }
    };

    if (category) {
      where.category = category;
    }

    if (status) {
      where.status = status;
    }

    if (search) {
      where.OR = [
        { title: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } },
        // sin filtro por tags.has
      ];
    }

    if (minBudget || maxBudget) {
      where.budget = {};
      if (minBudget) where.budget.gte = parseFloat(minBudget as string);
      if (maxBudget) where.budget.lte = parseFloat(maxBudget as string);
    }

    const projects = await prisma.project.findMany({
      where,
      include: {
        creator: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true,
            trustScore: true,
            successfulProjects: true
          }
        },
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatar: true,
                trustScore: true
              }
            }
          }
        },
        _count: {
          select: {
            members: true
          }
        }
      },
      skip,
      take: parseInt(limit as string),
      orderBy: { createdAt: 'desc' }
    });

    const total = await prisma.project.count({ where });

    // Calcular score de recomendación para cada proyecto
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { offers: true, needs: true, sector: true }
    });

    const projectsWithScore = projects.map(project => {
      let recommendationScore = 0;
      
      // Score basado en requirements vs offers del usuario
      const userOffers = Array.isArray(currentUser?.offers) ? currentUser.offers : JSON.parse(currentUser?.offers as string || '[]');
      const projectRequirements = project.requirements as any || {};
      
      Object.keys(projectRequirements).forEach(req => {
        if (userOffers.some((offer: string) => 
          offer.toLowerCase().includes(req.toLowerCase()) || 
          req.toLowerCase().includes(offer.toLowerCase())
        )) {
          recommendationScore += 20;
        }
      });

      // Score por sector similar
      if (currentUser?.sector === project.creator.company) {
        recommendationScore += 15;
      }

      // Score por trust score del creador
      recommendationScore += project.creator.trustScore * 0.3;

      return {
        ...project,
        recommendationScore: Math.min(recommendationScore, 100),
        currentMemberCount: project._count.members,
        spotsLeft: project.maxMembers - project._count.members
      };
    });

    // Ordenar por score de recomendación
    projectsWithScore.sort((a, b) => b.recommendationScore - a.recommendationScore);

    res.json({
      projects: projectsWithScore,
      pagination: {
        page: parseInt(page as string),
        limit: parseInt(limit as string),
        total,
        pages: Math.ceil(total / parseInt(limit as string))
      }
    });

  } catch (error) {
    console.error('Error obteniendo proyectos:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getProjectById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = (req as any).userId;

    const project = await prisma.project.findUnique({
      where: { id },
      include: {
        creator: {
          select: {
            id: true,
            name: true,
            company: true,
            sector: true,
            description: true,
            avatar: true,
            trustScore: true,
            successfulProjects: true,
            totalEarned: true
          }
        },
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                company: true,
                avatar: true,
                trustScore: true,
                offers: true
              }
            }
          },
          orderBy: { joinedAt: 'asc' }
        },
        milestones: {
          orderBy: { createdAt: 'asc' }
        },
        chats: {
          where: { isActive: true }
        },
        _count: {
          select: { members: true }
        }
      }
    });

    if (!project) {
      return res.status(404).json({ message: 'Proyecto no encontrado' });
    }

    // Verificar si el usuario actual es miembro
    const currentUserMembership = project.members.find(m => m.userId === userId);
    const canViewDetails = project.isPublic || !!currentUserMembership;

    if (!canViewDetails) {
      return res.status(403).json({ message: 'No tienes permisos para ver este proyecto' });
    }

    // Calcular estadísticas del proyecto
    const completedMilestones = project.milestones.filter(m => m.status === 'COMPLETED').length;
    const totalMilestones = project.milestones.length;
    const progress = totalMilestones > 0 ? (completedMilestones / totalMilestones) * 100 : 0;

    res.json({
      project,
      userMembership: currentUserMembership,
      statistics: {
        progress,
        completedMilestones,
        totalMilestones,
        memberCount: project._count.members,
        spotsLeft: project.maxMembers - project._count.members
      }
    });

  } catch (error) {
    console.error('Error obteniendo proyecto:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const joinProject = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { projectId, contribution, requestedEquity } = req.body;

    // Verificar que el proyecto existe y acepta miembros
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: { 
        _count: { select: { members: true } },
        creator: { select: { id: true, name: true } }
      }
    });

    if (!project) {
      return res.status(404).json({ message: 'Proyecto no encontrado' });
    }

    if (project._count.members >= project.maxMembers) {
      return res.status(400).json({ message: 'El proyecto ya tiene el máximo de miembros' });
    }

    if (!['RECRUITING', 'PLANNING'].includes(project.status)) {
      return res.status(400).json({ message: 'El proyecto no está aceptando nuevos miembros' });
    }

    // Verificar que el usuario no sea ya miembro
    const existingMembership = await prisma.projectMember.findUnique({
      where: {
        userId_projectId: {
          userId,
          projectId
        }
      }
    });

    if (existingMembership) {
      return res.status(400).json({ message: 'Ya eres miembro de este proyecto' });
    }

    // Crear solicitud de membresía
    const membership = await prisma.projectMember.create({
      data: {
        userId,
        projectId,
        role: 'MEMBER',
        contribution: contribution || '',
        equityShare: requestedEquity || 0,
        status: 'PENDING'
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true,
            trustScore: true,
            offers: true
          }
        }
      }
    });

    // Crear notificación para el creador del proyecto
    await prisma.notification.create({
      data: {
        userId: project.creator.id,
        title: 'Nueva solicitud para unirse a tu proyecto',
        message: `${membership.user.name} quiere unirse a "${project.title}"`,
        type: 'PROJECT_INVITATION',
        entityId: membership.id
      }
    });

    res.status(201).json({
      message: 'Solicitud enviada exitosamente',
      membership
    });

  } catch (error) {
    console.error('Error uniéndose al proyecto:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const respondToJoinRequest = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { membershipId, status, equityShare } = req.body; // 'ACTIVE' o 'REMOVED'

    const membership = await prisma.projectMember.findUnique({
      where: { id: membershipId },
      include: {
        project: { 
          include: { creator: { select: { id: true } } }
        },
        user: { 
          select: { id: true, name: true } 
        }
      }
    });

    if (!membership) {
      return res.status(404).json({ message: 'Solicitud no encontrada' });
    }

    // Solo el creador puede aceptar/rechazar solicitudes
    if (membership.project.creator.id !== userId) {
      return res.status(403).json({ message: 'No tienes permisos para esta acción' });
    }

    if (membership.status !== 'PENDING') {
      return res.status(400).json({ message: 'La solicitud ya fue procesada' });
    }

    const updatedMembership = await prisma.projectMember.update({
      where: { id: membershipId },
      data: { 
        status,
        equityShare: status === 'ACTIVE' ? equityShare || 0 : 0
      }
    });

    if (status === 'ACTIVE') {
      // Agregar al usuario al chat del proyecto
      const projectChat = await prisma.chat.findFirst({
        where: { 
          projectId: membership.project.id,
          type: 'PROJECT'
        }
      });

      if (projectChat) {
        await prisma.chatParticipant.create({
          data: {
            userId: membership.user.id,
            chatId: projectChat.id,
            role: 'member'
          }
        });
      }
    }

    // Crear notificación para el usuario
    await prisma.notification.create({
      data: {
        userId: membership.user.id,
        title: status === 'ACTIVE' ? 'Solicitud aceptada' : 'Solicitud rechazada',
        message: status === 'ACTIVE' 
          ? `¡Bienvenido al proyecto "${membership.project.title}"!`
          : `Tu solicitud para "${membership.project.title}" fue rechazada`,
        type: 'PROJECT_INVITATION',
        entityId: membership.project.id
      }
    });

    res.json({
      message: status === 'ACTIVE' ? 'Miembro aceptado exitosamente' : 'Solicitud rechazada',
      membership: updatedMembership
    });

  } catch (error) {
    console.error('Error respondiendo solicitud:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getMyProjects = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { role } = req.query; // 'created', 'member', 'all'

    let where: any = {};

    if (role === 'created') {
      where.creatorId = userId;
    } else if (role === 'member') {
      where.members = {
        some: {
          userId,
          status: 'ACTIVE'
        }
      };
    } else {
      // all - proyectos donde participa de alguna manera
      where.OR = [
        { creatorId: userId },
        { 
          members: {
            some: {
              userId,
              status: 'ACTIVE'
            }
          }
        }
      ];
    }

    const projects = await prisma.project.findMany({
      where,
      include: {
        creator: {
          select: {
            id: true,
            name: true,
            avatar: true
          }
        },
        members: {
          where: { status: 'ACTIVE' },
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
        milestones: {
          where: { status: { not: 'COMPLETED' } },
          orderBy: { dueDate: 'asc' },
          take: 3
        },
        _count: {
          select: { members: true }
        }
      },
      orderBy: { updatedAt: 'desc' }
    });

    // Calcular progreso para cada proyecto
    const projectsWithProgress = await Promise.all(
      projects.map(async (project) => {
        const totalMilestones = await prisma.milestone.count({
          where: { projectId: project.id }
        });
        
        const completedMilestones = await prisma.milestone.count({
          where: { 
            projectId: project.id,
            status: 'COMPLETED'
          }
        });

        const progress = totalMilestones > 0 ? (completedMilestones / totalMilestones) * 100 : 0;

        return {
          ...project,
          progress,
          userRole: project.creatorId === userId ? 'CREATOR' : 
                   project.members.find(m => m.userId === userId)?.role || 'MEMBER'
        };
      })
    );

    res.json({
      projects: projectsWithProgress,
      total: projects.length
    });

  } catch (error) {
    console.error('Error obteniendo mis proyectos:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const createMilestone = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { title, description, dueDate, projectId, assignedTo, reward } = req.body;

    // Verificar que el usuario es miembro del proyecto
    const membership = await prisma.projectMember.findFirst({
      where: {
        userId,
        projectId,
        status: 'ACTIVE'
      },
      include: {
        project: { 
          select: { creatorId: true, title: true } 
        }
      }
    });

    if (!membership) {
      return res.status(403).json({ message: 'No tienes permisos para crear milestones en este proyecto' });
    }

    const milestone = await prisma.milestone.create({
      data: {
        title,
        description,
        dueDate: dueDate ? new Date(dueDate) : null,
        projectId,
        assignedTo: assignedTo || null,
        reward: reward ? parseFloat(reward) : null,
        status: 'PENDING'
      }
    });

    // Si se asignó a alguien, crear notificación
    if (assignedTo && assignedTo !== userId) {
      await prisma.notification.create({
        data: {
          userId: assignedTo,
          title: 'Nuevo milestone asignado',
          message: `Te asignaron "${title}" en el proyecto "${membership.project.title}"`,
          type: 'MILESTONE_COMPLETED',
          entityId: milestone.id
        }
      });
    }

    res.status(201).json({
      message: 'Milestone creado exitosamente',
      milestone
    });

  } catch (error) {
    console.error('Error creando milestone:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};