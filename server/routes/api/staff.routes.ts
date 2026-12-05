import { Router } from 'express';
import { createStaff, updateStaff, deleteStaff, getAllStaff, getStaffById } from '../../controllers/staff.controller';
import authMiddleware, { requirePermission } from '../../middleware/authentication.middleware';
import { validateSchema } from "../../middleware/validate.middleware";
import { createStaffSchema, updateStaffSchema, getAllStaffQuerySchema } from "../../schemas/staff.schema";
import { validateObjectId } from "../../middleware/validate-object-id.middleware";

const router = Router();

router.use(authMiddleware);

router.post('/', requirePermission("users.create"), validateSchema(createStaffSchema), createStaff);
router.put('/:id', requirePermission("users.update"), validateObjectId(), validateSchema(updateStaffSchema), updateStaff);
router.delete('/:id', requirePermission("users.delete"), validateObjectId(), deleteStaff);
router.get('/', requirePermission("users.view"), validateSchema(getAllStaffQuerySchema), getAllStaff);
router.get('/:id', requirePermission("users.view"), validateObjectId(), getStaffById);

export default router;
