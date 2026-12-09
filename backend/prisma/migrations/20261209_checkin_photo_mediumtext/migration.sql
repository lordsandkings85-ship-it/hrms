-- Widen checkInPhotoUrl from TEXT (64 KB) to MEDIUMTEXT (16 MB) so compressed webcam JPEG data URLs never hit ER_DATA_TOO_LONG.
ALTER TABLE `AttendanceLog` MODIFY COLUMN `checkInPhotoUrl` MEDIUMTEXT NULL;
