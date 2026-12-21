"""Table models. Importing this package registers every table on `SQLModel.metadata`."""

from wedding.models.admin import AdminSession, AdminUser
from wedding.models.audit import AuditAction, AuditLog
from wedding.models.event import Audience, Event, EventInvitee
from wedding.models.guest import Guest
from wedding.models.household import Household
from wedding.models.photo import Photo, PhotoStatus
from wedding.models.registry import RegistryClaim, RegistryItem
from wedding.models.rsvp import RsvpResponse, RsvpStatus

__all__ = [
    "AdminSession",
    "AdminUser",
    "Audience",
    "AuditAction",
    "AuditLog",
    "Event",
    "EventInvitee",
    "Guest",
    "Household",
    "Photo",
    "PhotoStatus",
    "RegistryClaim",
    "RegistryItem",
    "RsvpResponse",
    "RsvpStatus",
]
