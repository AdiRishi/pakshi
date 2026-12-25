/** The secret of an emailed link comes after `#`, and stays there so that a reload still has it. */
export const tokenInAddress = () => location.hash.slice(1);
