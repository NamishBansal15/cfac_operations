-- Flowers and buds always warn at 10 or fewer. The app no longer offers a choice for them.
update public.items set low_at = 10 where category_key in ('flowers', 'buds') and low_at is distinct from 10;
